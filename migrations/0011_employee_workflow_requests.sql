-- Employee-submitted, auditable workflow requests for attendance corrections,
-- profile contact changes and general workplace requests.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS employee_workflow_requests (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  request_type TEXT NOT NULL CHECK(request_type IN ('attendance_correction','profile_change','general')),
  work_date TEXT,
  payload_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(payload_json)),
  reason TEXT NOT NULL CHECK(length(trim(reason)) >= 12),
  evidence_key TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','cancelled')),
  review_note TEXT,
  reviewed_by TEXT REFERENCES users(id),
  reviewed_at TEXT,
  review_nonce TEXT,
  submitted_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK((request_type = 'attendance_correction' AND work_date IS NOT NULL) OR
        (request_type <> 'attendance_correction' AND work_date IS NULL))
);

CREATE INDEX IF NOT EXISTS idx_workflow_requests_branch_status_date
  ON employee_workflow_requests(branch_id,status,submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_workflow_requests_employee_date
  ON employee_workflow_requests(employee_id,submitted_at DESC);

-- This link makes attendance-correction application idempotent on retries.
ALTER TABLE attendance_events ADD COLUMN workflow_request_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_attendance_events_workflow_request
  ON attendance_events(workflow_request_id)
  WHERE workflow_request_id IS NOT NULL;
