import { Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseIntPipe, Post, Query, DefaultValuePipe, UseGuards } from '@nestjs/common';
import { ApiKeyGuard } from '../common/api-key.guard';
import { DlqService } from './dlq.service';

@Controller('dlq')
@UseGuards(ApiKeyGuard)
export class DlqController {
  constructor(private readonly dlq: DlqService) {}

  @Get()
  list(@Query('limit', new DefaultValuePipe(50), ParseIntPipe) limit: number) {
    return this.dlq.list(Math.min(Math.max(limit, 1), 500));
  }

  @Post('replay')
  replayAll() {
    return this.dlq.replayAll();
  }

  @Post(':id/replay')
  replay(@Param('id') id: string) {
    return this.dlq.replay(id);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  discard(@Param('id') id: string): Promise<void> {
    return this.dlq.discard(id);
  }
}
