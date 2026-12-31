-- For a planner set up before sign-up requests existed. Run once.
ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE users ADD COLUMN about TEXT NOT NULL DEFAULT '';
DELETE FROM invites WHERE user_id IS NULL;
