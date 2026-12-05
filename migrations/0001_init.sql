PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
INSERT OR IGNORE INTO settings(key, value) VALUES ('server_open', '0');

CREATE TABLE IF NOT EXISTS builds (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  game_version TEXT NOT NULL,
  loader TEXT NOT NULL,
  mod_version TEXT NOT NULL DEFAULT '',
  manifest_json TEXT NOT NULL DEFAULT '{}',
  object_key TEXT,
  sha256 TEXT,
  is_active INTEGER NOT NULL DEFAULT 0 CHECK (is_active IN (0,1)),
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_builds_updated ON builds(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_builds_active ON builds(is_active);

CREATE TABLE IF NOT EXISTS share_codes (
  code_hash TEXT PRIMARY KEY,
  build_id TEXT NOT NULL REFERENCES builds(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  uses_left INTEGER NOT NULL CHECK (uses_left >= 0),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_share_expiry ON share_codes(expires_at);
