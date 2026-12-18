CREATE TABLE IF NOT EXISTS submission_hits (
  id BIGSERIAL PRIMARY KEY,
  ip TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS submission_hits_ip_created_idx ON submission_hits (ip, created_at);
