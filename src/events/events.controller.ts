import { Body, Controller, HttpCode, HttpException, HttpStatus, Post, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { ApiKeyGuard } from '../common/api-key.guard';
import { RateLimitGuard } from '../common/rate-limit.guard';
import { IngestBatchDto, IngestEventDto } from './dto/ingest-event.dto';
import { BackpressureError, EventsService, IngestResult } from './events.service';

@Controller('events')
@UseGuards(ApiKeyGuard, RateLimitGuard)
export class EventsController {
  constructor(private readonly events: EventsService) {}

  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  ingestOne(@Body() body: IngestEventDto, @Res({ passthrough: true }) res: Response): Promise<IngestResult> {
    return this.handle([body], res);
  }

  @Post('batch')
  @HttpCode(HttpStatus.ACCEPTED)
  ingestBatch(@Body() body: IngestBatchDto, @Res({ passthrough: true }) res: Response): Promise<IngestResult> {
    return this.handle(body.events, res);
  }

  private async handle(events: IngestEventDto[], res: Response): Promise<IngestResult> {
    try {
      return await this.events.ingest(events);
    } catch (err) {
      if (err instanceof BackpressureError) {
        res.setHeader('Retry-After', '5');
        throw new HttpException('Ingestion is busy, retry later', HttpStatus.SERVICE_UNAVAILABLE);
      }
      throw err;
    }
  }
}
