import { Module } from '@nestjs/common';
import { ConfigModule } from './config/config.module';
import { DatabaseModule } from './database/database.module';
import { EventsRepository } from './events/events.repository';
import { HealthModule } from './health/health.module';
import { MetricsModule } from './metrics/metrics.module';
import { EventsProcessor } from './queue/events.processor';
import { QueueModule } from './queue/queue.module';
import { RedisModule } from './redis/redis.module';

/** Worker: consumes the queue and writes to Postgres. Serves only /health and /metrics. */
@Module({
  imports: [ConfigModule, RedisModule, DatabaseModule, MetricsModule, QueueModule, HealthModule],
  providers: [EventsRepository, EventsProcessor],
})
export class WorkerModule {}
