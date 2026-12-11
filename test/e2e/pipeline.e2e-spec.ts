import { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/bootstrap';
import { migrate } from '../../src/database/migrate';
import { WorkerModule } from '../../src/worker.module';

const DATABASE_URL = process.env.DATABASE_URL ?? 'postgres://app:app@localhost:5432/events_test';
const KEY = 'e2e-key';

async function eventually<T>(fn: () => Promise<T>, ok: (v: T) => boolean, timeoutMs = 10_000): Promise<T> {
  const start = Date.now();
  for (;;) {
    const value = await fn();
    if (ok(value)) return value;
    if (Date.now() - start > timeoutMs) throw new Error(`condition not met in ${timeoutMs}ms: ${JSON.stringify(value)}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

describe('Ingestion pipeline (API + worker + Redis + Postgres)', () => {
  let api: INestApplication;
  let worker: INestApplication;
  let pool: Pool;
  const run = Date.now().toString(36);
  const id = (name: string) => `${name}-${run}`;

  beforeAll(async () => {
    Object.assign(process.env, {
      DATABASE_URL,
      API_KEYS: `${KEY},other-key`,
      QUEUE_NAME: `e2e-${run}`,
      RATE_LIMIT_CAPACITY: '1000',
      RATE_LIMIT_REFILL_PER_SEC: '1000',
      MAX_BATCH_SIZE: '2000',
      JOB_ATTEMPTS: '2',
      JOB_BACKOFF_MS: '50',
      WORKER_CONCURRENCY: '10',
    });
    await migrate(DATABASE_URL, () => undefined);
    pool = new Pool({ connectionString: DATABASE_URL });
    await pool.query('TRUNCATE events');

    api = configureApp(await NestFactory.create(AppModule, { logger: false }));
    await api.init();
    worker = configureApp(await NestFactory.create(WorkerModule, { logger: false }));
    await worker.init();
  });

  afterAll(async () => {
    await worker?.close();
    await api?.close();
    await pool?.end();
  });

  const stored = (eventId: string) =>
    pool.query('SELECT event_id, type, source, payload FROM events WHERE event_id = $1', [eventId]).then((r) => r.rows);

  it('accepts an event and the worker stores it', async () => {
    const res = await request(api.getHttpServer())
      .post('/events')
      .set('x-api-key', KEY)
      .send({ eventId: id('single'), type: 'page.view', source: 'web', payload: { path: '/pricing' } })
      .expect(202);
    expect(res.body).toEqual({ accepted: 1, eventIds: [id('single')] });

    const rows = await eventually(() => stored(id('single')), (r) => r.length === 1);
    expect(rows[0]).toMatchObject({ type: 'page.view', source: 'web', payload: { path: '/pricing' } });
  });

  it('stores a batch', async () => {
    const events = Array.from({ length: 25 }, (_, i) => ({ eventId: id(`batch-${i}`), type: 'click', source: 'app' }));
    await request(api.getHttpServer()).post('/events/batch').set('x-api-key', KEY).send({ events }).expect(202);
    await eventually(
      () => pool.query("SELECT count(*)::int AS n FROM events WHERE event_id LIKE $1", [`batch-%-${run}`]).then((r) => r.rows[0].n),
      (n) => n === 25,
    );
  });

  it('stores a repeated eventId once', async () => {
    const body = { eventId: id('dup'), type: 'signup', source: 'web' };
    for (let i = 0; i < 3; i++) {
      await request(api.getHttpServer()).post('/events').set('x-api-key', KEY).send(body).expect(202);
    }
    await eventually(() => stored(id('dup')), (r) => r.length === 1);
    await new Promise((r) => setTimeout(r, 300));
    expect(await stored(id('dup'))).toHaveLength(1);
  });

  it('rejects requests without a valid API key', async () => {
    await request(api.getHttpServer()).post('/events').send({ type: 't', source: 's' }).expect(401);
    await request(api.getHttpServer()).post('/events').set('x-api-key', 'wrong').send({ type: 't', source: 's' }).expect(401);
  });

  it('rejects invalid events with the reasons', async () => {
    const res = await request(api.getHttpServer())
      .post('/events')
      .set('x-api-key', KEY)
      .send({ type: 'has spaces', source: 'web', unknown: 1 })
      .expect(400);
    expect(res.body.message).toEqual(expect.arrayContaining(['property unknown should not exist']));
  });

  it('refuses a batch larger than the rate limit capacity', async () => {
    const events = Array.from({ length: 1001 }, () => ({ type: 't', source: 's' }));
    await request(api.getHttpServer()).post('/events/batch').set('x-api-key', 'other-key').send({ events }).expect(413);
  });

  it('returns 429 with Retry-After once a key runs out of tokens', async () => {
    const events = Array.from({ length: 1000 }, (_, i) => ({ eventId: id(`burst-${i}`), type: 't', source: 's' }));
    await request(api.getHttpServer()).post('/events/batch').set('x-api-key', 'other-key').send({ events }).expect(202);
    const res = await request(api.getHttpServer())
      .post('/events/batch')
      .set('x-api-key', 'other-key')
      .send({ events: events.slice(0, 500) })
      .expect(429);
    expect(Number(res.headers['retry-after'])).toBeGreaterThanOrEqual(1);
  });

  it('dead-letters a poison event, then replays and discards it', async () => {
    const eventId = id('poison');
    await request(api.getHttpServer())
      .post('/events')
      .set('x-api-key', KEY)
      .send({ eventId, type: 'order.created', source: 'checkout', schemaVersion: 9 })
      .expect(202);

    const dlq = () => request(api.getHttpServer()).get('/dlq').set('x-api-key', KEY).then((r) => r.body);
    const listed = await eventually(dlq, (b) => b.items.some((i: { id: string }) => i.id === eventId));
    const item = listed.items.find((i: { id: string }) => i.id === eventId);
    expect(item.failedReason).toContain('schemaVersion 9');
    expect(await stored(eventId)).toHaveLength(0);

    // Replay sends it through the worker again; it is still invalid, so it lands back in the DLQ.
    await request(api.getHttpServer()).post(`/dlq/${eventId}/replay`).set('x-api-key', KEY).expect(201);
    await eventually(dlq, (b) => b.items.some((i: { id: string; deadLetteredAt: string }) => i.id === eventId && i.deadLetteredAt !== item.deadLetteredAt));

    await request(api.getHttpServer()).delete(`/dlq/${eventId}`).set('x-api-key', KEY).expect(204);
    await request(api.getHttpServer()).delete(`/dlq/${eventId}`).set('x-api-key', KEY).expect(404);
  });

  it('reports health and metrics', async () => {
    await request(api.getHttpServer()).get('/health').expect(200, { status: 'ok', postgres: 'up', redis: 'up' });
    const api$ = await request(api.getHttpServer()).get('/metrics').expect(200);
    expect(api$.text).toContain('ingest_events_accepted_total');
    expect(api$.text).toMatch(/queue_jobs\{queue="e2e-[a-z0-9]+",state="waiting"\}/);
    const worker$ = await request(worker.getHttpServer()).get('/metrics').expect(200);
    expect(worker$.text).toMatch(/worker_events_processed_total\{result="inserted"\} \d+/);
    expect(worker$.text).toMatch(/worker_events_dead_lettered_total [1-9]/);
  });
});
