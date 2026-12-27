CREATE TABLE analysis_cache (
  session_id TEXT NOT NULL,
  cache_key TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY(session_id, cache_key)
);
