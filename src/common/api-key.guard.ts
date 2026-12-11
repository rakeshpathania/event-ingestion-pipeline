import { CanActivate, ExecutionContext, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';
import { APP_CONFIG, AppConfig } from '../config/config';

export const API_KEY_HEADER = 'x-api-key';

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request & { apiKey?: string }>();
    const key = req.header(API_KEY_HEADER);
    if (!key) throw new UnauthorizedException('Missing x-api-key header');
    for (const allowed of this.config.apiKeys) {
      if (safeEqual(key, allowed)) {
        req.apiKey = allowed;
        return true;
      }
    }
    throw new UnauthorizedException('Invalid API key');
  }
}
