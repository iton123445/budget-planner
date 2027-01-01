CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, salt TEXT NOT NULL, key_hash TEXT NOT NULL,
  seq INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active', about TEXT NOT NULL DEFAULT ''); -- status: waiting, active or paused
CREATE TABLE IF NOT EXISTS entries (
  user_id TEXT NOT NULL, id TEXT NOT NULL, type TEXT NOT NULL, updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL, data TEXT NOT NULL, seq INTEGER NOT NULL, PRIMARY KEY (user_id, id));
CREATE INDEX IF NOT EXISTS entries_seq ON entries (user_id, seq);
CREATE TABLE IF NOT EXISTS logins (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL);
-- Codes for choosing a new password.
CREATE TABLE IF NOT EXISTS invites (code_hash TEXT PRIMARY KEY, user_id TEXT, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS attempts (ip TEXT NOT NULL, at INTEGER NOT NULL);
-- Wrong passwords in a row, for one username from one connection ("ip name") and from everywhere ("* name").
CREATE TABLE IF NOT EXISTS locks (key TEXT PRIMARY KEY, fails INTEGER NOT NULL, until INTEGER NOT NULL, at INTEGER NOT NULL);
