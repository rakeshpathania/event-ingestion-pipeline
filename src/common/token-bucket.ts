import type { Redis } from 'ioredis';

/**
 * Token bucket in a single Lua script, so check-and-take is atomic across every
 * API instance. The clock comes from Redis TIME, so instances with skewed
 * clocks still agree. Cost lets a batch of N events spend N tokens.
 *
 * Returns { allowed, remaining, retryAfterMs }.
 */
const TOKEN_BUCKET_LUA = `
local key = KEYS[1]
local capacity = tonumber(ARGV[1])
local refill_per_sec = tonumber(ARGV[2])
local cost = tonumber(ARGV[3])
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)

local data = redis.call('HMGET', key, 'tokens', 'ts')
local tokens = tonumber(data[1])
local ts = tonumber(data[2])
if tokens == nil then tokens = capacity end
if ts == nil then ts = now end

local elapsed = math.max(0, now - ts)
tokens = math.min(capacity, tokens + (elapsed * refill_per_sec) / 1000)

local allowed = 0
local retry_after = 0
if tokens >= cost then
  tokens = tokens - cost
  allowed = 1
else
  retry_after = math.ceil(((cost - tokens) * 1000) / refill_per_sec)
end

redis.call('HSET', key, 'tokens', tostring(tokens), 'ts', tostring(now))
redis.call('PEXPIRE', key, math.ceil((capacity * 1000) / refill_per_sec) + 1000)
return { allowed, math.floor(tokens), retry_after }
`;

export interface TokenBucketResult {
  allowed: boolean;
  remaining: number;
  retryAfterMs: number;
}

export class TokenBucket {
  constructor(
    private readonly redis: Redis,
    private readonly capacity: number,
    private readonly refillPerSec: number,
    private readonly prefix = 'ratelimit:',
  ) {
    if (capacity <= 0 || refillPerSec <= 0) {
      throw new Error('Token bucket capacity and refill rate must be positive');
    }
  }

  async take(id: string, cost = 1): Promise<TokenBucketResult> {
    if (cost > this.capacity) {
      // Can never succeed, so say so instead of asking the client to wait forever.
      return { allowed: false, remaining: 0, retryAfterMs: -1 };
    }
    const [allowed, remaining, retryAfterMs] = (await this.redis.eval(
      TOKEN_BUCKET_LUA,
      1,
      `${this.prefix}${id}`,
      this.capacity,
      this.refillPerSec,
      cost,
    )) as [number, number, number];
    return { allowed: allowed === 1, remaining, retryAfterMs };
  }
}
