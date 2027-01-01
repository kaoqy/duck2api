CREATE TABLE IF NOT EXISTS proxy_subscription (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT    NOT NULL,
  url           TEXT    NOT NULL,
  enabled       INTEGER NOT NULL DEFAULT 1,
  interval_sec  INTEGER NOT NULL DEFAULT 1800,
  user_agent    TEXT,
  last_fetch_at INTEGER,
  last_success_at INTEGER,
  last_error    TEXT,
  last_count    INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER
);
CREATE INDEX IF NOT EXISTS idx_proxy_subscription_enabled ON proxy_subscription(enabled);

ALTER TABLE proxy_node ADD COLUMN subscription_id INTEGER;
ALTER TABLE proxy_node ADD COLUMN external_key TEXT;
ALTER TABLE proxy_node ADD COLUMN priority INTEGER NOT NULL DEFAULT 100;
ALTER TABLE proxy_node ADD COLUMN fail_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE proxy_node ADD COLUMN success_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE proxy_node ADD COLUMN last_failure_at INTEGER;
ALTER TABLE proxy_node ADD COLUMN last_success_at INTEGER;
ALTER TABLE proxy_node ADD COLUMN cooldown_until INTEGER NOT NULL DEFAULT 0;

CREATE UNIQUE INDEX IF NOT EXISTS idx_proxy_node_sub_key
  ON proxy_node(subscription_id, external_key)
  WHERE subscription_id IS NOT NULL;
