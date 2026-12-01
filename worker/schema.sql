CREATE TABLE IF NOT EXISTS users (
  name TEXT PRIMARY KEY,
  pin_hash TEXT,
  pin_salt TEXT,
  fails INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0,
  token_version INTEGER NOT NULL DEFAULT 1,
  last_nudge INTEGER NOT NULL DEFAULT 0,
  nudge_n INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO users (name) VALUES ('Jeff'), ('Nicole'), ('Jeffery'), ('Faith');

CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  title TEXT NOT NULL,
  url TEXT,
  store TEXT NOT NULL,
  notes TEXT,
  price TEXT,
  priority INTEGER NOT NULL DEFAULT 2,
  position REAL NOT NULL DEFAULT 0,
  image_id TEXT,
  image_url TEXT,
  claimed_by TEXT,
  claimed_at INTEGER,
  removed INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS items_owner ON items (owner, position);

CREATE TABLE IF NOT EXISTS chat_usage (
  user TEXT NOT NULL,
  day TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user, day)
);

CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  messages TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
