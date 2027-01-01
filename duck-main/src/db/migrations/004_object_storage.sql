CREATE TABLE IF NOT EXISTS storage_config (
  id                 INTEGER PRIMARY KEY CHECK (id = 1),
  enabled            INTEGER NOT NULL DEFAULT 0,
  endpoint           TEXT,
  region             TEXT    NOT NULL DEFAULT 'auto',
  bucket             TEXT,
  access_key_id      TEXT,
  secret_access_key  TEXT,
  public_base_url    TEXT,
  key_prefix         TEXT    NOT NULL DEFAULT 'duckai/',
  path_style         INTEGER NOT NULL DEFAULT 0,
  cache_control      TEXT    NOT NULL DEFAULT 'public, max-age=31536000, immutable',
  fallback_local     INTEGER NOT NULL DEFAULT 1,
  updated_at         INTEGER
);

ALTER TABLE image_asset ADD COLUMN object_url TEXT;
