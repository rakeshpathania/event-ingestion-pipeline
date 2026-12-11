import { Inject, Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { Job, Queue, UnrecoverableError, Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import { APP_CONFIG, AppConfig } from '../config/config';
import { EventJobData, SUPPORTED_SCHEMA_VERSION } from '../events/event.types';
import { EventsRepository } from '../events/events.repository';
import { InsertBatcher } from '../events/insert-batcher';
import { MetricsService } from '../metrics/metrics.service';
import { REDIS } from '../redis/redis.module';
import { isFinalFailure } from './dead-letter';
import { DLQ_QUEUE, DeadLetterJobData } from './queue.module';

/**
 * Consumes the events queue. Rows are written through an InsertBatcher, so
 * concurrent jobs share multi-row INSERTs. Transient errors (database down, timeouts) are
 * retried with exponential backoff. Bad input fails at once with
 * UnrecoverableError. Either way, a job that will not be retried is copied
 * to the dead-letter queue with its reason.
 */
@Injectable()
export class EventsProcessor implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(EventsProcessor.name);
  private worker?: Worker<EventJobData>;
  private connection?: Redis;
  private readonly batcher: InsertBatcher;

  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(DLQ_QUEUE) private readonly dlq: Queue<DeadLetterJobData>,
    private readonly repository: EventsRepository,
    private readonly metrics: MetricsService,
  ) {
    this.batcher = new InsertBatcher((events) => this.repository.insertMany(events), config.queue.insertBatchSize, config.queue.insertMaxWaitMs);
  }

  onModuleInit(): void {
    // A worker needs its own blocking connection; BullMQ won't close one it was given.
    this.connection = this.redis.duplicate();
    this.worker = new Worker<EventJobData>(this.config.queue.name, (job) => this.process(job), {
      connection: this.connection,
      concurrency: this.config.queue.concurrency,
    });
    this.worker.on('failed', (job, err) => {
      if (job) void this.onFailed(job, err);
    });
    this.worker.on('error', (err) => this.logger.error(`worker error: ${err.message}`));
  }

  async process(job: Job<EventJobData>): Promise<void> {
    const event = job.data;
    const stop = this.metrics.processingSeconds.startTimer();
    try {
      if (event.schemaVersion > SUPPORTED_SCHEMA_VERSION) {
        throw new UnrecoverableError(
          `schemaVersion ${event.schemaVersion} is not supported (max ${SUPPORTED_SCHEMA_VERSION})`,
        );
      }
      const inserted = await this.batcher.add(event);
      this.metrics.processed.inc({ result: inserted ? 'inserted' : 'duplicate' });
      this.metrics.endToEndLagSeconds.observe((Date.now() - Date.parse(event.receivedAt)) / 1000);
    } finally {
      stop();
    }
  }

  async onFailed(job: Job<EventJobData>, err: Error): Promise<void> {
    const final = isFinalFailure(job.attemptsMade, job.opts.attempts, err);
    this.metrics.failures.inc({ final: String(final) });
    if (!final) {
      this.logger.warn(`event ${job.data.eventId} failed attempt ${job.attemptsMade}: ${err.message}`);
      return;
    }
    try {
      await this.dlq.add(
        'dead-letter',
        {
          event: job.data,
          failedReason: err.message,
          attemptsMade: job.attemptsMade,
          deadLetteredAt: new Date().toISOString(),
        },
        { jobId: job.data.eventId },
      );
      this.metrics.deadLettered.inc();
      this.logger.error(`event ${job.data.eventId} moved to DLQ after ${job.attemptsMade} attempt(s): ${err.message}`);
    } catch (dlqErr) {
      // The original job stays in the failed set, so nothing is lost.
      this.logger.error(`could not dead-letter ${job.data.eventId}: ${(dlqErr as Error).message}`);
    }
  }

  async onApplicationShutdown(): Promise<void> {
    // Lets in-flight jobs finish before the process exits.
    await this.worker?.close();
    await this.batcher.flush();
    await this.connection?.quit().catch(() => undefined);
  }
}
