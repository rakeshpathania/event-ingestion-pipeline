/** Shape of a job on the events queue. Plain JSON so it survives Redis. */
export interface EventJobData {
  eventId: string;
  type: string;
  source: string;
  occurredAt: string;
  receivedAt: string;
  schemaVersion: number;
  payload: Record<string, unknown>;
}

/** Highest payload schema version the worker understands. */
export const SUPPORTED_SCHEMA_VERSION = 2;

/** Upper bound on one event's serialized payload. */
export const MAX_PAYLOAD_BYTES = 32 * 1024;
