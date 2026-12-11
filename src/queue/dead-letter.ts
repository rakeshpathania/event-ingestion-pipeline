import { UnrecoverableError } from 'bullmq';

/**
 * Decide whether a failed attempt is the last one. BullMQ fires "failed" on
 * every failed attempt, retries included, so the worker asks this before it
 * copies a job to the dead-letter queue.
 *
 * attemptsMade is the count after this failure.
 */
export function isFinalFailure(attemptsMade: number, maxAttempts: number | undefined, err: Error): boolean {
  if (err instanceof UnrecoverableError || err.name === 'UnrecoverableError') return true;
  return attemptsMade >= (maxAttempts ?? 1);
}
