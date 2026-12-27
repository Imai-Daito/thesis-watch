CREATE INDEX rate_limits_scope_type_time_idx ON rate_limits(session_id, type, created_at);
