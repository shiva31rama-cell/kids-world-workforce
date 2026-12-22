-- Add an optional employee address and reversible activity-log trash metadata.
-- Existing employee and audit rows are preserved.
ALTER TABLE employees ADD COLUMN address TEXT NOT NULL DEFAULT '';
ALTER TABLE audit_events ADD COLUMN deleted_at TEXT;
ALTER TABLE audit_events ADD COLUMN deleted_by TEXT REFERENCES users(id);

CREATE INDEX IF NOT EXISTS idx_audit_events_deleted_created
  ON audit_events(deleted_at, created_at DESC);
