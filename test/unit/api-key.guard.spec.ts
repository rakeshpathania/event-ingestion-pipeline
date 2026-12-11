import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { ApiKeyGuard } from '../../src/common/api-key.guard';
import { testConfig } from './helpers';

function context(headers: Record<string, string>) {
  const req: { header: (n: string) => string | undefined; apiKey?: string } = {
    header: (name: string) => headers[name.toLowerCase()],
  };
  const ctx = { switchToHttp: () => ({ getRequest: () => req }) } as unknown as ExecutionContext;
  return { ctx, req };
}

describe('ApiKeyGuard', () => {
  const guard = new ApiKeyGuard(testConfig());

  it('accepts a configured key and records it on the request', () => {
    const { ctx, req } = context({ 'x-api-key': 'key-b' });
    expect(guard.canActivate(ctx)).toBe(true);
    expect(req.apiKey).toBe('key-b');
  });

  it('rejects a missing key', () => {
    expect(() => guard.canActivate(context({}).ctx)).toThrow(UnauthorizedException);
  });

  it('rejects an unknown key, including a prefix of a real one', () => {
    expect(() => guard.canActivate(context({ 'x-api-key': 'key' }).ctx)).toThrow(UnauthorizedException);
    expect(() => guard.canActivate(context({ 'x-api-key': 'nope' }).ctx)).toThrow(UnauthorizedException);
  });
});
