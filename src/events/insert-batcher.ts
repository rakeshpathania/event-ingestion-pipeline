import { EventJobData } from './event.types';

export type InsertMany = (events: EventJobData[]) => Promise<Set<string>>;

interface Pending {
  event: EventJobData;
  resolve: (inserted: boolean) => void;
  reject: (err: unknown) => void;
}

/**
 * Write coalescing. Each BullMQ job calls add() for its own event; calls that
 * arrive within maxWaitMs of each other share one multi-row INSERT. With a
 * worker concurrency of a few hundred this turns hundreds of round trips into
 * one, while every job still gets its own result (or error) back, so retries
 * and dead-lettering keep working per event.
 */
export class InsertBatcher {
  private pending: Pending[] = [];
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly insertMany: InsertMany,
    private readonly maxBatch = 500,
    private readonly maxWaitMs = 5,
  ) {}

  add(event: EventJobData): Promise<boolean> {
    return new Promise<boolean>((resolve, reject) => {
      this.pending.push({ event, resolve, reject });
      if (this.pending.length >= this.maxBatch) {
        void this.flush();
      } else if (!this.timer) {
        this.timer = setTimeout(() => void this.flush(), this.maxWaitMs);
      }
    });
  }

  async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    const batch = this.pending;
    this.pending = [];
    if (batch.length === 0) return;
    try {
      const inserted = await this.insertMany(batch.map((p) => p.event));
      for (const p of batch) p.resolve(inserted.delete(p.event.eventId));
    } catch (err) {
      for (const p of batch) p.reject(err);
    }
  }
}
