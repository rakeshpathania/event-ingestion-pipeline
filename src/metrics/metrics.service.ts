import { Injectable } from '@nestjs/common';
import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from 'prom-client';

type DepthSource = () => Promise<Record<string, number>>;

/** One registry per process. The API and the worker each expose their own /metrics. */
@Injectable()
export class MetricsService {
  readonly registry = new Registry();
  private depthSource?: DepthSource;

  readonly accepted = new Counter({
    name: 'ingest_events_accepted_total',
    help: 'Events accepted by the API and put on the queue',
    registers: [this.registry],
  });

  readonly rejected = new Counter({
    name: 'ingest_requests_rejected_total',
    help: 'Ingest requests rejected before queueing',
    labelNames: ['reason'] as const,
    registers: [this.registry],
  });

  readonly processed = new Counter({
    name: 'worker_events_processed_total',
    help: 'Events the worker finished, split by whether they were new or duplicates',
    labelNames: ['result'] as const,
    registers: [this.registry],
  });

  readonly failures = new Counter({
    name: 'worker_event_failures_total',
    help: 'Failed processing attempts; final="true" when the job will not be retried',
    labelNames: ['final'] as const,
    registers: [this.registry],
  });

  readonly deadLettered = new Counter({
    name: 'worker_events_dead_lettered_total',
    help: 'Events moved to the dead-letter queue',
    registers: [this.registry],
  });

  readonly processingSeconds = new Histogram({
    name: 'worker_processing_duration_seconds',
    help: 'Time spent processing one event',
    buckets: [0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1],
    registers: [this.registry],
  });

  readonly endToEndLagSeconds = new Histogram({
    name: 'ingest_end_to_end_lag_seconds',
    help: 'Time from the API accepting an event to the worker storing it',
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30],
    registers: [this.registry],
  });

  constructor() {
    collectDefaultMetrics({ register: this.registry });
    const self = this;
    new Gauge({
      name: 'queue_jobs',
      help: 'Jobs in the events and dead-letter queues by state',
      labelNames: ['queue', 'state'] as const,
      registers: [this.registry],
      async collect() {
        if (!self.depthSource) return;
        this.reset();
        const counts = await self.depthSource();
        for (const [key, value] of Object.entries(counts)) {
          const [queue, state] = key.split(':');
          this.set({ queue, state }, value);
        }
      },
    });
  }

  /** Keys look like "events:waiting" or "events-dlq:waiting". */
  setQueueDepthSource(source: DepthSource): void {
    this.depthSource = source;
  }
}
