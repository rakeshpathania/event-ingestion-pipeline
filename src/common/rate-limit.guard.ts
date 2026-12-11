import { CanActivate, ExecutionContext, HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { Redis } from 'ioredis';
import { APP_CONFIG, AppConfig } from '../config/config';
import { MetricsService } from '../metrics/metrics.service';
import { REDIS } from '../redis/redis.module';
import { TokenBucket } from './token-bucket';

/**
 * Per-API-key token bucket. A batch costs one token per event, so a client
 * cannot dodge the limit by packing more events into each request.
 * Must run after ApiKeyGuard.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly bucket: TokenBucket;

  constructor(
    @Inject(REDIS) redis: Redis,
    @Inject(APP_CONFIG) config: AppConfig,
    private readonly metrics: MetricsService,
  ) {
    this.bucket = new TokenBucket(redis, config.rateLimit.capacity, config.rateLimit.refillPerSec);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const req = http.getRequest<Request & { apiKey?: string }>();
    const res = http.getResponse<Response>();
    const body = req.body as { events?: unknown } | undefined;
    const cost = Array.isArray(body?.events) ? Math.max(1, body.events.length) : 1;

    const result = await this.bucket.take(req.apiKey ?? 'anonymous', cost);
    res.setHeader('X-RateLimit-Remaining', String(result.remaining));
    if (result.allowed) return true;

    this.metrics.rejected.inc({ reason: 'rate_limited' });
    if (result.retryAfterMs < 0) {
      throw new HttpException('Batch is larger than the rate limit allows in one request', HttpStatus.PAYLOAD_TOO_LARGE);
    }
    res.setHeader('Retry-After', String(Math.max(1, Math.ceil(result.retryAfterMs / 1000))));
    throw new HttpException('Rate limit exceeded', HttpStatus.TOO_MANY_REQUESTS);
  }
}
