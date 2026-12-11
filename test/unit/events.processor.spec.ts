import { Job, Queue, UnrecoverableError } from 'bullmq';
import type { Redis } from 'ioredis';
import { EventJobData } from '../../src/events/event.types';
import { EventsRepository } from '../../src/events/events.repository';
import { MetricsService } from '../../src/metrics/metrics.service';
import { EventsProcessor } from '../../src/queue/events.processor';
import { DeadLetterJobData } from '../../src/queue/queue.module';
import { testConfig } from './helpers';

const event: EventJobData = {
  eventId: 'evt-1',
  type: 'page.view',
  source: 'web',
  occurredAt: '2026-01-01T00:00:00.000Z',
  receivedAt: new Date().toISOString(),
  schemaVersion: 1,
  payload: {},
};

function job(data: EventJobData, attemptsMade = 0, attempts = 5): Job<EventJobData> {
  return { data, attemptsMade, opts: { attempts } } as unknown as Job<EventJobData>;
}

function setup(insertResult: boolean | Error = true) {
  const repository = {
    insertMany: jest.fn((events: EventJobData[]) =>
      insertResult instanceof Error
        ? Promise.reject(insertResult)
        : Promise.resolve(new Set(insertResult ? events.map((e) => e.eventId) : [])),
    ),
  };
  const dlq = { add: jest.fn().mockResolvedValue(undefined) };
  const metrics = new MetricsService();
  const processor = new EventsProcessor(
    {} as Redis,
    testConfig(),
    dlq as unknown as Queue<DeadLetterJobData>,
    repository as unknown as EventsRepository,
    metrics,
  );
  return { processor, repository, dlq, metrics };
}

async function counter(metrics: MetricsService, name: 'processed' | 'failures', label: Record<string, string>) {
  const values = (await metrics[name].get()).values;
  return values.find((v) => Object.entries(label).every(([k, val]) => (v.labels as Record<string, unknown>)[k] === val))?.value ?? 0;
}

describe('EventsProcessor.process', () => {
  it('stores a new event', async () => {
    const { processor, repository, metrics } = setup(true);
    await processor.process(job(event));
    expect(repository.insertMany).toHaveBeenCalledWith([event]);
    expect(await counter(metrics, 'processed', { result: 'inserted' })).toBe(1);
  });

  it('counts a duplicate without failing', async () => {
    const { processor, metrics } = setup(false);
    await processor.process(job(event));
    expect(await counter(metrics, 'processed', { result: 'duplicate' })).toBe(1);
  });

  it('refuses unknown schema versions without touching the database', async () => {
    const { processor, repository } = setup();
    await expect(processor.process(job({ ...event, schemaVersion: 99 }))).rejects.toBeInstanceOf(UnrecoverableError);
    expect(repository.insertMany).not.toHaveBeenCalled();
  });

  it('lets database errors bubble up so BullMQ retries', async () => {
    const { processor } = setup(new Error('connection refused'));
    await expect(processor.process(job(event))).rejects.toThrow('connection refused');
  });
});

describe('EventsProcessor.onFailed', () => {
  it('does not dead-letter while retries remain', async () => {
    const { processor, dlq, metrics } = setup();
    await processor.onFailed(job(event, 2), new Error('timeout'));
    expect(dlq.add).not.toHaveBeenCalled();
    expect(await counter(metrics, 'failures', { final: 'false' })).toBe(1);
  });

  it('dead-letters after the last attempt, keyed by eventId', async () => {
    const { processor, dlq, metrics } = setup();
    await processor.onFailed(job(event, 5), new Error('timeout'));
    expect(dlq.add).toHaveBeenCalledWith(
      'dead-letter',
      expect.objectContaining({ event, failedReason: 'timeout', attemptsMade: 5 }),
      { jobId: 'evt-1' },
    );
    expect((await metrics.deadLettered.get()).values[0].value).toBe(1);
  });

  it('dead-letters unrecoverable errors on the first attempt', async () => {
    const { processor, dlq } = setup();
    await processor.onFailed(job(event, 1), new UnrecoverableError('bad schema'));
    expect(dlq.add).toHaveBeenCalledTimes(1);
  });

  it('survives a DLQ write failure', async () => {
    const { processor, dlq } = setup();
    dlq.add.mockRejectedValueOnce(new Error('redis down'));
    await expect(processor.onFailed(job(event, 5), new Error('timeout'))).resolves.toBeUndefined();
  });
});
