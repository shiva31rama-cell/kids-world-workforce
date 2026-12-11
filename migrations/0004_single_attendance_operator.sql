-- Enforce one active non-admin attendance operator at the database level.
CREATE UNIQUE INDEX IF NOT EXISTS idx_single_active_attendance_operator
  ON attendance_operator_access((1))
  WHERE revoked_at IS NULL;
