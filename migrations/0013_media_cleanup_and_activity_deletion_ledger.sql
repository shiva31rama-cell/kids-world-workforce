-- Durable retry queue for private R2 objects and a separate ledger for permanent activity-log deletion.
-- The cleanup queue is intentionally not FK-cascaded from employees: media cleanup may outlive an employee row.
CREATE TABLE IF NOT EXISTS media_cleanup_jobs (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  employee_id TEXT NOT NULL,
  storage_key TEXT NOT NULL UNIQUE,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error TEXT,
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_media_cleanup_jobs_pending
  ON media_cleanup_jobs(branch_id, completed_at, created_at);

CREATE TABLE IF NOT EXISTS activity_deletion_ledger (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  target_event_id TEXT NOT NULL,
  target_action TEXT NOT NULL,
  target_entity_type TEXT NOT NULL,
  target_actor_name TEXT NOT NULL,
  target_created_at TEXT NOT NULL,
  deleted_by TEXT NOT NULL REFERENCES users(id),
  deleted_by_name TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (length(trim(reason)) >= 12),
  deleted_at TEXT NOT NULL,
  UNIQUE (branch_id, target_event_id)
);
CREATE INDEX IF NOT EXISTS idx_activity_deletion_ledger_branch_deleted
  ON activity_deletion_ledger(branch_id, deleted_at DESC);

-- Normal application SQL cannot update or delete ledger rows.
-- A database owner with direct D1 privileges remains outside this control boundary.
CREATE TRIGGER IF NOT EXISTS trg_activity_deletion_ledger_no_update
BEFORE UPDATE ON activity_deletion_ledger
BEGIN
  SELECT RAISE(ABORT, 'activity deletion ledger entries are append-only');
END;
CREATE TRIGGER IF NOT EXISTS trg_activity_deletion_ledger_no_delete
BEFORE DELETE ON activity_deletion_ledger
BEGIN
  SELECT RAISE(ABORT, 'activity deletion ledger entries are append-only');
END;
