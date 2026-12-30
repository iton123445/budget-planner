-- For a planner set up before accounts existed. Run after schema.sql. The old tables stay as they were.
INSERT OR IGNORE INTO users (id, name, salt, key_hash, seq, created_at)
  SELECT 'owner', 'owner', s.value, k.value, q.value, unixepoch() * 1000 FROM meta s, meta k, meta q
  WHERE s.key = 'salt' AND k.key = 'key_hash' AND q.key = 'seq';
INSERT OR IGNORE INTO entries (user_id, id, type, updated_at, deleted, data, seq)
  SELECT 'owner', id, type, updated_at, deleted, data, seq FROM records;
INSERT OR IGNORE INTO logins (token_hash, user_id, expires_at) SELECT token_hash, 'owner', expires_at FROM sessions;
