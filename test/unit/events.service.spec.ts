import { BadRequestException } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { EventJobData } from '../../src/events/event.types';
import { BackpressureError, EventsService } from '../../src/events/events.service';
import { MetricsService } from '../../src/metrics/metrics.service';
import { testConfig } from './helpers';

class FixedClockEventsService extends EventsService {
  clock = new Date('2026-03-01T12:00:00.000Z');
  protected now(): Date {
    return this.clock;
  }
}

function setup(waiting = 0, config = testConfig()) {
  const queue = {
    addBulk: jest.fn().mockResolvedValue([]),
    getJobCounts: jest.fn().mockResolvedValue({ waiting, delayed: 0 }),
  };
  const metrics = new MetricsService();
  const service = new FixedClockEventsService(queue as unknown as Queue<EventJobData>, config, metrics);
  return { queue, metrics, service };
}

describe('EventsService', () => {
  it('queues events with defaults filled in and eventId as the job id', async () => {
    const { service, queue } = setup();
    const result = await service.ingest([
      { eventId: 'e-1', type: 'page.view', source: 'web' },
      { type: 'click', source: 'web', occurredAt: '2026-02-28T00:00:00.000Z', schemaVersion: 2, payload: { x: 1 } },
    ]);

    expect(result.accepted).toBe(2);
    expect(result.eventIds[0]).toBe('e-1');
    expect(result.eventIds[1]).toMatch(/^[0-9a-f-]{36}$/);

    const jobs = queue.addBulk.mock.calls[0][0];
    expect(jobs[0]).toEqual({
      name: 'page.view',
      opts: { jobId: 'e-1' },
      data: {
        eventId: 'e-1',
        type: 'page.view',
        source: 'web',
        occurredAt: '2026-03-01T12:00:00.000Z',
        receivedAt: '2026-03-01T12:00:00.000Z',
        schemaVersion: 1,
        payload: {},
      },
    });
    expect(jobs[1].data.occurredAt).toBe('2026-02-28T00:00:00.000Z');
    expect(jobs[1].opts.jobId).toBe(result.eventIds[1]);
  });

  it('counts accepted events', async () => {
    const { service, metrics } = setup();
    await service.ingest([{ type: 'a', source: 's' }, { type: 'b', source: 's' }]);
    expect((await metrics.accepted.get()).values[0].value).toBe(2);
  });

  it('rejects batches over the configured size', async () => {
    const { service, queue } = setup(0, testConfig({ maxBatchSize: 2 }));
    const events = Array.from({ length: 3 }, () => ({ type: 't', source: 's' }));
    await expect(service.ingest(events)).rejects.toBeInstanceOf(BadRequestException);
    expect(queue.addBulk).not.toHaveBeenCalled();
  });

  it('rejects oversized payloads', async () => {
    const { service } = setup();
    const payload = { blob: 'x'.repeat(40 * 1024) };
    await expect(service.ingest([{ type: 't', source: 's', payload }])).rejects.toBeInstanceOf(BadRequestException);
  });

  it('applies backpressure when the queue is too deep', async () => {
    const { service, queue } = setup(1000);
    await expect(service.ingest([{ type: 't', source: 's' }])).rejects.toBeInstanceOf(BackpressureError);
    expect(queue.addBulk).not.toHaveBeenCalled();
  });

  it('caches queue depth for one second', async () => {
    const { service, queue } = setup();
    await service.ingest([{ type: 't', source: 's' }]);
    await service.ingest([{ type: 't', source: 's' }]);
    expect(queue.getJobCounts).toHaveBeenCalledTimes(1);

    service.clock = new Date(service.clock.getTime() + 1500);
    await service.ingest([{ type: 't', source: 's' }]);
    expect(queue.getJobCounts).toHaveBeenCalledTimes(2);
  });
});
