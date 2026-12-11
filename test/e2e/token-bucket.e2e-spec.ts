import IORedis from 'ioredis';
import { TokenBucket } from '../../src/common/token-bucket';

describe('TokenBucket (real Redis)', () => {
  const redis = new IORedis(process.env.REDIS_URL ?? 'redis://localhost:6379');
  const prefix = `test:bucket:${Date.now()}:`;

  afterAll(async () => {
    const keys = await redis.keys(`${prefix}*`);
    if (keys.length) await redis.del(...keys);
    await redis.quit();
  });

  it('allows up to capacity, then refuses with a retry hint', async () => {
    const bucket = new TokenBucket(redis, 5, 1, prefix);
    for (let i = 0; i < 5; i++) {
      expect((await bucket.take('client-a')).allowed).toBe(true);
    }
    const denied = await bucket.take('client-a');
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfterMs).toBeGreaterThan(0);
    expect(denied.retryAfterMs).toBeLessThanOrEqual(1000);
  });

  it('keeps separate buckets per key', async () => {
    const bucket = new TokenBucket(redis, 2, 1, prefix);
    await bucket.take('client-b', 2);
    expect((await bucket.take('client-b')).allowed).toBe(false);
    expect((await bucket.take('client-c')).allowed).toBe(true);
  });

  it('charges a batch its full cost', async () => {
    const bucket = new TokenBucket(redis, 10, 1, prefix);
    expect((await bucket.take('client-d', 8)).remaining).toBe(2);
    expect((await bucket.take('client-d', 3)).allowed).toBe(false);
  });

  it('refills over time', async () => {
    const bucket = new TokenBucket(redis, 2, 20, prefix);
    await bucket.take('client-e', 2);
    expect((await bucket.take('client-e')).allowed).toBe(false);
    await new Promise((r) => setTimeout(r, 120));
    expect((await bucket.take('client-e')).allowed).toBe(true);
  });

  it('says a request bigger than capacity can never pass', async () => {
    const bucket = new TokenBucket(redis, 3, 1, prefix);
    expect(await bucket.take('client-f', 4)).toEqual({ allowed: false, remaining: 0, retryAfterMs: -1 });
  });

  it('is atomic under concurrent requests', async () => {
    const bucket = new TokenBucket(redis, 50, 1, prefix);
    const results = await Promise.all(Array.from({ length: 80 }, () => bucket.take('client-g')));
    expect(results.filter((r) => r.allowed)).toHaveLength(50);
  });
});
