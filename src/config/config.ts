export interface AppConfig {
  port: number;
  workerMetricsPort: number;
  apiKeys: Set<string>;
  databaseUrl: string;
  redisUrl: string;
  rateLimit: { capacity: number; refillPerSec: number };
  queue: {
    name: string;
    dlqName: string;
    maxDepth: number;
    attempts: number;
    backoffMs: number;
    concurrency: number;
    insertBatchSize: number;
    insertMaxWaitMs: number;
  };
  maxBatchSize: number;
}

function int(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number.parseInt(raw, 10);
  if (Number.isNaN(value) || value < 0) {
    throw new Error(`Environment variable ${name} must be a non-negative integer, got "${raw}"`);
  }
  return value;
}

export function loadConfig(): AppConfig {
  const queueName = process.env.QUEUE_NAME ?? 'events';
  return {
    port: int('PORT', 3000),
    workerMetricsPort: int('WORKER_METRICS_PORT', 3001),
    apiKeys: new Set(
      (process.env.API_KEYS ?? 'dev-key-1')
        .split(',')
        .map((k) => k.trim())
        .filter(Boolean),
    ),
    databaseUrl: process.env.DATABASE_URL ?? 'postgres://app:app@localhost:5432/events',
    redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
    rateLimit: {
      capacity: int('RATE_LIMIT_CAPACITY', 2000),
      refillPerSec: int('RATE_LIMIT_REFILL_PER_SEC', 1000),
    },
    queue: {
      name: queueName,
      dlqName: `${queueName}-dlq`,
      maxDepth: int('MAX_QUEUE_DEPTH', 100_000),
      attempts: int('JOB_ATTEMPTS', 5),
      backoffMs: int('JOB_BACKOFF_MS', 500),
      concurrency: int('WORKER_CONCURRENCY', 200),
      insertBatchSize: int('INSERT_BATCH_SIZE', 500),
      insertMaxWaitMs: int('INSERT_MAX_WAIT_MS', 5),
    },
    maxBatchSize: int('MAX_BATCH_SIZE', 500),
  };
}

export const APP_CONFIG = Symbol('APP_CONFIG');
