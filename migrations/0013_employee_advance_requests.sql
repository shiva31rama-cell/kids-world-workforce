-- Employee-requested salary advances are separate from Admin-entered payments.
-- An advance is only written to employee_advances after an Admin approves it.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS employee_advance_requests (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  amount_paise INTEGER NOT NULL CHECK(amount_paise BETWEEN 1 AND 1000000000),
  needed_by TEXT NOT NULL,
  reason TEXT NOT NULL CHECK(length(trim(reason)) >= 12),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK(status IN ('pending','approved','rejected','cancelled')),
  review_note TEXT,
  reviewed_by TEXT REFERENCES users(id),
  reviewed_at TEXT,
  review_nonce TEXT,
  created_advance_id TEXT REFERENCES employee_advances(id) ON DELETE SET NULL,
  submitted_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_advance_requests_branch_status_date
  ON employee_advance_requests(branch_id,status,submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_advance_requests_employee_date
  ON employee_advance_requests(employee_id,submitted_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_advance_requests_advance_id
  ON employee_advance_requests(created_advance_id)
  WHERE created_advance_id IS NOT NULL;
