CREATE TABLE IF NOT EXISTS entries (
  id TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_entries_date ON entries(json_extract(data,'$.date'));
CREATE TABLE IF NOT EXISTS bills (
  id TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS pots (
  id TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS idempotency (
  request_key TEXT PRIMARY KEY,
  transaction_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
