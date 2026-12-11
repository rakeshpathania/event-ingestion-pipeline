import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { IngestBatchDto, IngestEventDto } from '../../src/events/dto/ingest-event.dto';

async function errorsFor<T extends object>(cls: new () => T, body: object): Promise<string[]> {
  const errors = await validate(plainToInstance(cls, body), { whitelist: true, forbidNonWhitelisted: true });
  const flatten = (es: typeof errors): string[] =>
    es.flatMap((e) => [...Object.values(e.constraints ?? {}), ...flatten(e.children ?? [])]);
  return flatten(errors);
}

describe('IngestEventDto', () => {
  it('accepts a minimal event', async () => {
    expect(await errorsFor(IngestEventDto, { type: 'page.view', source: 'web' })).toEqual([]);
  });

  it('accepts a full event', async () => {
    const body = {
      eventId: 'evt_123-abc',
      type: 'order.created',
      source: 'checkout',
      occurredAt: '2026-01-01T10:00:00.000Z',
      schemaVersion: 2,
      payload: { orderId: 42 },
    };
    expect(await errorsFor(IngestEventDto, body)).toEqual([]);
  });

  it.each([
    ['bad eventId', { eventId: 'has spaces', type: 't', source: 's' }],
    ['empty type', { type: '', source: 's' }],
    ['missing source', { type: 't' }],
    ['non-ISO timestamp', { type: 't', source: 's', occurredAt: 'yesterday' }],
    ['array payload', { type: 't', source: 's', payload: [1, 2] }],
    ['unknown field', { type: 't', source: 's', extra: true }],
  ])('rejects %s', async (_name, body) => {
    expect((await errorsFor(IngestEventDto, body)).length).toBeGreaterThan(0);
  });
});

describe('IngestBatchDto', () => {
  it('validates every event in the batch', async () => {
    const errors = await errorsFor(IngestBatchDto, { events: [{ type: 'ok', source: 's' }, { type: 'ok' }] });
    expect(errors).toEqual(expect.arrayContaining([expect.stringContaining('source')]));
  });

  it('rejects an empty batch', async () => {
    expect((await errorsFor(IngestBatchDto, { events: [] })).length).toBeGreaterThan(0);
  });
});
