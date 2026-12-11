import { AppConfig } from '../../src/config/config';

export function testConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    port: 0,
    workerMetricsPort: 0,
    apiKeys: new Set(['key-a', 'key-b']),
    databaseUrl: 'postgres://unused',
    redisUrl: 'redis://unused',
    rateLimit: { capacity: 100, refillPerSec: 100 },
    queue: { name: 'events', dlqName: 'events-dlq', maxDepth: 1000, attempts: 5, backoffMs: 10, concurrency: 1, insertBatchSize: 100, insertMaxWaitMs: 1 },
    maxBatchSize: 10,
    ...overrides,
  };
}
