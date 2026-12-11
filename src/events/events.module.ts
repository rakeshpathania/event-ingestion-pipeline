import { Module } from '@nestjs/common';
import { ApiKeyGuard } from '../common/api-key.guard';
import { RateLimitGuard } from '../common/rate-limit.guard';
import { EventsController } from './events.controller';
import { EventsService } from './events.service';

@Module({
  controllers: [EventsController],
  providers: [EventsService, ApiKeyGuard, RateLimitGuard],
})
export class EventsModule {}
