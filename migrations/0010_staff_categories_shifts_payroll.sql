-- Extend the existing two-branch workforce schema for categories, shift types and payroll.
-- This migration is intentionally additive; it does not rewrite historical attendance.

-- One active attendance operator per branch. Admins can always operate attendance.
ALTER TABLE attendance_operator_access ADD COLUMN branch_id TEXT REFERENCES branches(id);
UPDATE attendance_operator_access
SET branch_id = COALESCE(
  (SELECT e.branch_id FROM users u JOIN employees e ON e.id=u.employee_id WHERE u.id=attendance_operator_access.user_id),
  'branch-1'
)
WHERE branch_id IS NULL;
DROP INDEX IF EXISTS idx_single_active_attendance_operator;
CREATE UNIQUE INDEX IF NOT EXISTS idx_single_active_attendance_operator_per_branch
  ON attendance_operator_access(branch_id)
  WHERE revoked_at IS NULL AND branch_id IS NOT NULL;

-- Branch-level defaults. Employee-level overrides can be set by an Admin.
ALTER TABLE branch_settings ADD COLUMN full_time_shift_start TEXT NOT NULL DEFAULT '09:00';
ALTER TABLE branch_settings ADD COLUMN full_time_shift_end TEXT NOT NULL DEFAULT '18:00';
ALTER TABLE branch_settings ADD COLUMN part_time_shift_start TEXT NOT NULL DEFAULT '09:00';
ALTER TABLE branch_settings ADD COLUMN part_time_shift_end TEXT NOT NULL DEFAULT '14:00';
ALTER TABLE branch_settings ADD COLUMN late_deduction_paise INTEGER NOT NULL DEFAULT 0
  CHECK(late_deduction_paise BETWEEN 0 AND 100000000);

-- Classification values are explicit admin-managed labels, not inferred attributes.
-- Service subcategories include housekeeping, security and maintenance.
ALTER TABLE employees ADD COLUMN staff_category TEXT NOT NULL DEFAULT 'service'
  CHECK(staff_category IN ('girls','supervisor','manager','service'));
ALTER TABLE employees ADD COLUMN staff_subcategory TEXT NOT NULL DEFAULT ''
  CHECK(staff_subcategory IN ('','housekeeping','security','maintenance'));
ALTER TABLE employees ADD COLUMN employment_type TEXT NOT NULL DEFAULT 'full_time'
  CHECK(employment_type IN ('full_time','part_time'));
ALTER TABLE employees ADD COLUMN shift_start_override TEXT;
ALTER TABLE employees ADD COLUMN shift_end_override TEXT;
ALTER TABLE employees ADD COLUMN late_deduction_override_paise INTEGER
  CHECK(late_deduction_override_paise IS NULL OR late_deduction_override_paise BETWEEN 0 AND 100000000);

CREATE INDEX IF NOT EXISTS idx_employees_branch_category_type
  ON employees(branch_id,staff_category,staff_subcategory,employment_type,status,deleted_at);

-- Preserve wage rates over time so changing today's daily wage does not rewrite past reports.
CREATE TABLE IF NOT EXISTS employee_wage_history (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  daily_wage_paise INTEGER NOT NULL CHECK(daily_wage_paise BETWEEN 0 AND 1000000000),
  effective_from TEXT NOT NULL,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_employee_wage_history_effective
  ON employee_wage_history(employee_id,effective_from DESC);

INSERT INTO employee_wage_history(id,employee_id,branch_id,daily_wage_paise,effective_from,created_by,created_at)
SELECT 'initial-wage-'||e.id,e.id,e.branch_id,e.daily_wage_paise,e.joined_on,NULL,CURRENT_TIMESTAMP
FROM employees e
WHERE e.branch_id IS NOT NULL
  AND NOT EXISTS(SELECT 1 FROM employee_wage_history h WHERE h.employee_id=e.id);

-- Admin-entered overtime. Amounts are stored in paise, not recalculated from a later wage change.
CREATE TABLE IF NOT EXISTS overtime_entries (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  work_date TEXT NOT NULL,
  minutes INTEGER NOT NULL CHECK(minutes BETWEEN 1 AND 720),
  hourly_rate_paise INTEGER NOT NULL CHECK(hourly_rate_paise BETWEEN 0 AND 1000000000),
  amount_paise INTEGER NOT NULL CHECK(amount_paise BETWEEN 0 AND 1000000000),
  status TEXT NOT NULL DEFAULT 'approved' CHECK(status IN ('pending','approved','rejected')),
  note TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL REFERENCES users(id),
  reviewed_by TEXT REFERENCES users(id),
  reviewed_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_overtime_branch_employee_date
  ON overtime_entries(branch_id,employee_id,work_date,status);

-- Advances are recorded separately and shown as deductions in the employee/admin wage statement.
CREATE TABLE IF NOT EXISTS employee_advances (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  paid_on TEXT NOT NULL,
  amount_paise INTEGER NOT NULL CHECK(amount_paise BETWEEN 1 AND 1000000000),
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','void')),
  created_by TEXT NOT NULL REFERENCES users(id),
  voided_by TEXT REFERENCES users(id),
  voided_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_advances_branch_employee_date
  ON employee_advances(branch_id,employee_id,paid_on,status);

-- Optional one-off additions/deductions (for example, a separately approved adjustment).
CREATE TABLE IF NOT EXISTS payroll_adjustments (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  adjustment_date TEXT NOT NULL,
  direction TEXT NOT NULL CHECK(direction IN ('addition','deduction')),
  amount_paise INTEGER NOT NULL CHECK(amount_paise BETWEEN 1 AND 1000000000),
  reason TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payroll_adjustments_branch_employee_date
  ON payroll_adjustments(branch_id,employee_id,adjustment_date);
