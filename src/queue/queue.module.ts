import { Global, Inject, Module, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { APP_CONFIG, AppConfig } from '../config/config';
import { EventJobData } from '../events/event.types';
import { MetricsService } from '../metrics/metrics.service';
import { REDIS } from '../redis/redis.module';

export const EVENTS_QUEUE = Symbol('EVENTS_QUEUE');
export const DLQ_QUEUE = Symbol('DLQ_QUEUE');

export interface DeadLetterJobData {
  event: EventJobData;
  failedReason: string;
  attemptsMade: number;
  deadLetteredAt: string;
}

const DEPTH_STATES = ['waiting', 'active', 'delayed', 'failed'] as const;

@Global()
@Module({
  providers: [
    {
      provide: EVENTS_QUEUE,
      inject: [REDIS, APP_CONFIG],
      useFactory: (redis: Redis, config: AppConfig) =>
        new Queue<EventJobData>(config.queue.name, {
          connection: redis,
          defaultJobOptions: {
            attempts: config.queue.attempts,
            backoff: { type: 'exponential', delay: config.queue.backoffMs },
            // Keep recent completed jobs so a re-sent eventId is dropped at the queue.
            removeOnComplete: { age: 3600, count: 10_000 },
            removeOnFail: { age: 24 * 3600, count: 10_000 },
          },
        }),
    },
    {
      provide: DLQ_QUEUE,
      inject: [REDIS, APP_CONFIG],
      // Nothing consumes the DLQ: jobs wait there until someone replays or deletes them.
      useFactory: (redis: Redis, config: AppConfig) => new Queue<DeadLetterJobData>(config.queue.dlqName, { connection: redis }),
    },
  ],
  exports: [EVENTS_QUEUE, DLQ_QUEUE],
})
export class QueueModule implements OnModuleInit, OnApplicationShutdown {
  constructor(
    @Inject(EVENTS_QUEUE) private readonly events: Queue<EventJobData>,
    @Inject(DLQ_QUEUE) private readonly dlq: Queue<DeadLetterJobData>,
    private readonly metrics: MetricsService,
  ) {}

  onModuleInit(): void {
    this.metrics.setQueueDepthSource(async () => {
      const [main, dead] = await Promise.all([
        this.events.getJobCounts(...DEPTH_STATES),
        this.dlq.getJobCounts('waiting'),
      ]);
      const out: Record<string, number> = {};
      for (const [state, n] of Object.entries(main)) out[`${this.events.name}:${state}`] = n;
      out[`${this.dlq.name}:waiting`] = dead.waiting ?? 0;
      return out;
    });
  }

  async onApplicationShutdown(): Promise<void> {
    await Promise.all([this.events.close(), this.dlq.close()]);
  }
}
