import { Module } from '@nestjs/common';
import { ConfigModule } from './config/config.module';
import { DatabaseModule } from './database/database.module';
import { DemoModule } from './demo/demo.module';
import { DlqModule } from './dlq/dlq.module';
import { EventsModule } from './events/events.module';
import { HealthModule } from './health/health.module';
import { MetricsModule } from './metrics/metrics.module';
import { QueueModule } from './queue/queue.module';
import { RedisModule } from './redis/redis.module';

/** HTTP API: accepts events and puts them on the queue. */
@Module({
  imports: [ConfigModule, RedisModule, DatabaseModule, MetricsModule, QueueModule, EventsModule, DlqModule, HealthModule, DemoModule],
})
export class AppModule {}
