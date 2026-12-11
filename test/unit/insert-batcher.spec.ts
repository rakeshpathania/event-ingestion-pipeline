import { EventJobData } from '../../src/events/event.types';
import { InsertBatcher } from '../../src/events/insert-batcher';

const ev = (eventId: string): EventJobData => ({
  eventId,
  type: 't',
  source: 's',
  occurredAt: '2026-01-01T00:00:00.000Z',
  receivedAt: '2026-01-01T00:00:00.000Z',
  schemaVersion: 1,
  payload: {},
});

describe('InsertBatcher', () => {
  it('coalesces concurrent adds into one insert and reports per-event results', async () => {
    const insertMany = jest.fn(async (events: EventJobData[]) => new Set(events.map((e) => e.eventId).filter((id) => id !== 'b')));
    const batcher = new InsertBatcher(insertMany, 100, 5);

    const results = await Promise.all(['a', 'b', 'c'].map((id) => batcher.add(ev(id))));

    expect(insertMany).toHaveBeenCalledTimes(1);
    expect(insertMany.mock.calls[0][0].map((e) => e.eventId)).toEqual(['a', 'b', 'c']);
    expect(results).toEqual([true, false, true]);
  });

  it('flushes as soon as the batch is full', async () => {
    const insertMany = jest.fn(async (events: EventJobData[]) => new Set(events.map((e) => e.eventId)));
    const batcher = new InsertBatcher(insertMany, 2, 10_000);
    await Promise.all([batcher.add(ev('a')), batcher.add(ev('b'))]);
    expect(insertMany).toHaveBeenCalledTimes(1);
  });

  it('splits into several inserts when more than one batch arrives', async () => {
    const insertMany = jest.fn(async (events: EventJobData[]) => new Set(events.map((e) => e.eventId)));
    const batcher = new InsertBatcher(insertMany, 2, 5);
    await Promise.all(['a', 'b', 'c', 'd', 'e'].map((id) => batcher.add(ev(id))));
    expect(insertMany.mock.calls.map((c) => c[0].length)).toEqual([2, 2, 1]);
  });

  it('only marks the first copy of a repeated id in one batch as new', async () => {
    const insertMany = jest.fn(async () => new Set(['a']));
    const batcher = new InsertBatcher(insertMany, 10, 1);
    expect(await Promise.all([batcher.add(ev('a')), batcher.add(ev('a'))])).toEqual([true, false]);
  });

  it('rejects every event in a failed batch so each job retries', async () => {
    const batcher = new InsertBatcher(async () => {
      throw new Error('db down');
    }, 10, 1);
    const results = await Promise.allSettled([batcher.add(ev('a')), batcher.add(ev('b'))]);
    expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected']);
  });
});
