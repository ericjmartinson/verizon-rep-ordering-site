CREATE TABLE IF NOT EXISTS order_counters (
  name TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);

INSERT INTO order_counters (name, value)
VALUES ('request', 1000)
ON CONFLICT (name) DO NOTHING;

CREATE TABLE IF NOT EXISTS orders (
  id BIGSERIAL PRIMARY KEY,
  request_id TEXT NOT NULL UNIQUE,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  order_kind TEXT NOT NULL,
  webhook_status TEXT NOT NULL,
  webhook_error TEXT,
  payload_json JSONB NOT NULL
);

CREATE INDEX IF NOT EXISTS orders_created_at_idx ON orders (created_at DESC);
