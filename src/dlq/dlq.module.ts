import { Module } from '@nestjs/common';
import { ApiKeyGuard } from '../common/api-key.guard';
import { DlqController } from './dlq.controller';
import { DlqService } from './dlq.service';

@Module({
  controllers: [DlqController],
  providers: [DlqService, ApiKeyGuard],
})
export class DlqModule {}
