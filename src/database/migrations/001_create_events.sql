CREATE TABLE IF NOT EXISTS events (
  id           BIGSERIAL PRIMARY KEY,
  event_id     TEXT        NOT NULL UNIQUE,
  source       TEXT        NOT NULL,
  type         TEXT        NOT NULL,
  occurred_at  TIMESTAMPTZ NOT NULL,
  received_at  TIMESTAMPTZ NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  payload      JSONB       NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS events_type_occurred_at_idx ON events (type, occurred_at DESC);
CREATE INDEX IF NOT EXISTS events_source_occurred_at_idx ON events (source, occurred_at DESC);
