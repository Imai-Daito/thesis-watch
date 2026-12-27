CREATE TABLE attempts (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  client_request_id TEXT,
  sequence INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  data TEXT NOT NULL,
  UNIQUE(session_id, client_request_id),
  UNIQUE(session_id, sequence)
);
