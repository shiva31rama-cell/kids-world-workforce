-- Configurable, auditable attendance cycles per employee, branch and business date.
-- Existing one-in/one-out daily rows are copied into cycle 1 without altering history.

ALTER TABLE branch_settings
  ADD COLUMN max_check_ins_per_day INTEGER NOT NULL DEFAULT 3
  CHECK(max_check_ins_per_day BETWEEN 1 AND 20);

ALTER TABLE attendance_data_deletion_logs
  ADD COLUMN attendance_cycles_deleted INTEGER NOT NULL DEFAULT 0;

ALTER TABLE branch_settings
  ADD COLUMN max_check_outs_per_day INTEGER NOT NULL DEFAULT 3
  CHECK(max_check_outs_per_day BETWEEN 1 AND 20);

CREATE TABLE IF NOT EXISTS attendance_cycles (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id),
  branch_id TEXT REFERENCES branches(id),
  work_date TEXT NOT NULL,
  cycle_number INTEGER NOT NULL CHECK(cycle_number BETWEEN 1 AND 20),
  state TEXT NOT NULL CHECK(state IN ('present','late')),
  check_in_at TEXT NOT NULL,
  check_in_latitude REAL NOT NULL,
  check_in_longitude REAL NOT NULL,
  check_in_accuracy REAL NOT NULL,
  check_in_distance_meters REAL NOT NULL,
  check_in_evidence_key TEXT,
  check_in_actor_user_id TEXT REFERENCES users(id),
  check_out_at TEXT,
  check_out_latitude REAL,
  check_out_longitude REAL,
  check_out_accuracy REAL,
  check_out_distance_meters REAL,
  check_out_evidence_key TEXT,
  check_out_actor_user_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(employee_id, branch_id, work_date, cycle_number),
  CHECK(check_out_at IS NULL OR check_out_at > check_in_at)
);

INSERT OR IGNORE INTO attendance_cycles (
  id, employee_id, branch_id, work_date, cycle_number, state,
  check_in_at, check_in_latitude, check_in_longitude, check_in_accuracy,
  check_in_distance_meters, check_in_evidence_key, check_in_actor_user_id,
  check_out_at, check_out_latitude, check_out_longitude, check_out_accuracy,
  check_out_distance_meters, check_out_evidence_key, check_out_actor_user_id,
  created_at, updated_at
)
SELECT
  'legacy-cycle-' || a.id,
  a.employee_id,
  a.branch_id,
  a.work_date,
  1,
  a.state,
  a.check_in_at,
  a.check_in_latitude,
  a.check_in_longitude,
  a.check_in_accuracy,
  a.check_in_distance_meters,
  a.check_in_evidence_key,
  (SELECT ev.actor_user_id FROM attendance_events ev
    WHERE ev.employee_id=a.employee_id AND ev.work_date=a.work_date
      AND ev.event_type='check_in'
    ORDER BY ev.occurred_at ASC LIMIT 1),
  a.check_out_at,
  a.check_out_latitude,
  a.check_out_longitude,
  a.check_out_accuracy,
  a.check_out_distance_meters,
  a.check_out_evidence_key,
  (SELECT ev.actor_user_id FROM attendance_events ev
    WHERE ev.employee_id=a.employee_id AND ev.work_date=a.work_date
      AND ev.event_type='check_out'
    ORDER BY ev.occurred_at DESC LIMIT 1),
  a.created_at,
  a.updated_at
FROM attendance_days a;

CREATE UNIQUE INDEX IF NOT EXISTS idx_attendance_cycles_one_open_per_employee_day
  ON attendance_cycles(employee_id, branch_id, work_date)
  WHERE branch_id IS NOT NULL AND check_out_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_attendance_cycles_branch_date_employee
  ON attendance_cycles(branch_id, work_date, employee_id, cycle_number);

CREATE INDEX IF NOT EXISTS idx_attendance_cycles_employee_date
  ON attendance_cycles(employee_id, work_date, cycle_number);
