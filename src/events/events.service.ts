import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { APP_CONFIG, AppConfig } from '../config/config';
import { MetricsService } from '../metrics/metrics.service';
import { EVENTS_QUEUE } from '../queue/queue.module';
import { IngestEventDto } from './dto/ingest-event.dto';
import { EventJobData, MAX_PAYLOAD_BYTES } from './event.types';

export class BackpressureError extends Error {
  constructor(readonly depth: number) {
    super(`Queue is over its limit (${depth} jobs waiting)`);
  }
}

export interface IngestResult {
  accepted: number;
  eventIds: string[];
}

@Injectable()
export class EventsService {
  private depthCache = { value: 0, at: 0 };

  constructor(
    @Inject(EVENTS_QUEUE) private readonly queue: Queue<EventJobData>,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly metrics: MetricsService,
  ) {}

  /** Separate method so tests can control time. */
  protected now(): Date {
    return new Date();
  }

  async ingest(events: IngestEventDto[]): Promise<IngestResult> {
    if (events.length > this.config.maxBatchSize) {
      throw new BadRequestException(`A batch can hold at most ${this.config.maxBatchSize} events`);
    }

    const depth = await this.queueDepth();
    if (depth >= this.config.queue.maxDepth) {
      this.metrics.rejected.inc({ reason: 'backpressure' });
      throw new BackpressureError(depth);
    }

    const receivedAt = this.now().toISOString();
    const jobs = events.map((e) => this.toJob(e, receivedAt));
    // jobId = eventId, so BullMQ ignores a duplicate while the earlier job is still kept.
    await this.queue.addBulk(jobs.map((data) => ({ name: data.type, data, opts: { jobId: data.eventId } })));
    this.metrics.accepted.inc(jobs.length);
    return { accepted: jobs.length, eventIds: jobs.map((j) => j.eventId) };
  }

  private toJob(e: IngestEventDto, receivedAt: string): EventJobData {
    const payload = e.payload ?? {};
    if (Buffer.byteLength(JSON.stringify(payload)) > MAX_PAYLOAD_BYTES) {
      this.metrics.rejected.inc({ reason: 'invalid' });
      throw new BadRequestException(`payload of event ${e.eventId ?? '(no id)'} is larger than ${MAX_PAYLOAD_BYTES} bytes`);
    }
    return {
      eventId: e.eventId ?? randomUUID(),
      type: e.type,
      source: e.source,
      occurredAt: e.occurredAt ?? receivedAt,
      receivedAt,
      schemaVersion: e.schemaVersion ?? 1,
      payload,
    };
  }

  /** Depth is cached for a second so a traffic spike doesn't double Redis load. */
  private async queueDepth(): Promise<number> {
    const nowMs = this.now().getTime();
    if (nowMs - this.depthCache.at < 1000) return this.depthCache.value;
    const counts = await this.queue.getJobCounts('waiting', 'delayed');
    const value = (counts.waiting ?? 0) + (counts.delayed ?? 0);
    this.depthCache = { value, at: nowMs };
    return value;
  }
}
