-- Admin-only, auditable deletion of attendance data by completed date periods.
-- Employee data, profile media, leave requests, holidays and general audit history are intentionally separate.
CREATE TABLE IF NOT EXISTS attendance_data_deletion_logs (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT NOT NULL REFERENCES users(id),
  actor_name TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  attendance_days_deleted INTEGER NOT NULL DEFAULT 0,
  attendance_events_deleted INTEGER NOT NULL DEFAULT 0,
  reason TEXT NOT NULL,
  deleted_at TEXT NOT NULL,
  CHECK(end_date >= start_date)
);

CREATE INDEX IF NOT EXISTS idx_attendance_data_deletions_deleted_at
  ON attendance_data_deletion_logs(deleted_at DESC);
