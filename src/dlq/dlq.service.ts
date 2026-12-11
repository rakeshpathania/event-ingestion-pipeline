import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Queue } from 'bullmq';
import { EventJobData } from '../events/event.types';
import { DLQ_QUEUE, DeadLetterJobData, EVENTS_QUEUE } from '../queue/queue.module';

export interface DeadLetterView extends DeadLetterJobData {
  id: string;
}

@Injectable()
export class DlqService {
  constructor(
    @Inject(EVENTS_QUEUE) private readonly events: Queue<EventJobData>,
    @Inject(DLQ_QUEUE) private readonly dlq: Queue<DeadLetterJobData>,
  ) {}

  async list(limit = 50): Promise<{ total: number; items: DeadLetterView[] }> {
    const [total, jobs] = await Promise.all([
      this.dlq.getWaitingCount(),
      this.dlq.getWaiting(0, Math.max(0, limit - 1)),
    ]);
    return { total, items: jobs.map((j) => ({ id: j.id as string, ...j.data })) };
  }

  /** Puts the event back on the main queue with a fresh attempt budget. */
  async replay(id: string): Promise<{ replayed: string }> {
    const job = await this.dlq.getJob(id);
    if (!job) throw new NotFoundException(`No dead-lettered event ${id}`);
    const event = job.data.event;
    // A new jobId, because the failed original may still hold the old one.
    await this.events.add(event.type, event, { jobId: `${event.eventId}__replay_${Date.now()}` });
    await job.remove();
    return { replayed: event.eventId };
  }

  async replayAll(): Promise<{ replayed: number }> {
    let replayed = 0;
    for (;;) {
      const jobs = await this.dlq.getWaiting(0, 99);
      if (jobs.length === 0) return { replayed };
      for (const job of jobs) {
        await this.replay(job.id as string);
        replayed++;
      }
    }
  }

  async discard(id: string): Promise<void> {
    const job = await this.dlq.getJob(id);
    if (!job) throw new NotFoundException(`No dead-lettered event ${id}`);
    await job.remove();
  }
}
