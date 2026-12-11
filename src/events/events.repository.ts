import { Inject, Injectable } from '@nestjs/common';
import { Pool } from 'pg';
import { PG_POOL } from '../database/database.module';
import { EventJobData } from './event.types';

@Injectable()
export class EventsRepository {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /**
   * Idempotent multi-row insert. Copies of an eventId already stored (or
   * repeated inside the batch) are skipped. Returns the ids that were new.
   * unnest() keeps it to six parameters however large the batch is.
   */
  async insertMany(events: EventJobData[]): Promise<Set<string>> {
    if (events.length === 0) return new Set();
    const result = await this.pool.query<{ event_id: string }>(
      `INSERT INTO events (event_id, source, type, occurred_at, received_at, payload)
       SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::timestamptz[], $5::timestamptz[], $6::jsonb[])
       ON CONFLICT (event_id) DO NOTHING
       RETURNING event_id`,
      [
        events.map((e) => e.eventId),
        events.map((e) => e.source),
        events.map((e) => e.type),
        events.map((e) => e.occurredAt),
        events.map((e) => e.receivedAt),
        events.map((e) => JSON.stringify(e.payload)),
      ],
    );
    return new Set(result.rows.map((r) => r.event_id));
  }
}
