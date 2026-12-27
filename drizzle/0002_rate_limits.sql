CREATE TABLE rate_limits (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  type TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
