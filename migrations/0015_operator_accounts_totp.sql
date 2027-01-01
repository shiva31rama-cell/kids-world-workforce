-- Login IDs and dedicated attendance-operator account metadata.
-- Operator identities reuse the existing session/audit user FK without being linked to an employee.

ALTER TABLE users ADD COLUMN login_id TEXT;
ALTER TABLE users ADD COLUMN totp_secret_ciphertext TEXT;
ALTER TABLE users ADD COLUMN totp_secret_iv TEXT;
ALTER TABLE users ADD COLUMN totp_enabled INTEGER NOT NULL DEFAULT 0 CHECK(totp_enabled IN (0,1));
ALTER TABLE users ADD COLUMN totp_verified_at TEXT;

UPDATE users
SET login_id='KW-ADMIN-001'
WHERE role='admin' AND login_id IS NULL;

-- Re-number already registered employees into branch-coded login IDs.
-- A temporary unique value avoids collisions while replacing legacy KW-#### codes.
UPDATE employees
SET employee_code='KW-MIGRATING-' || id
WHERE branch_id IN ('branch-1','branch-2');

WITH ranked AS (
  SELECT id,branch_id,
    ROW_NUMBER() OVER (PARTITION BY branch_id ORDER BY joined_on,created_at,id) AS sequence_number
  FROM employees
  WHERE branch_id IN ('branch-1','branch-2')
)
UPDATE employees
SET employee_code=(
  SELECT 'KW-' || CASE WHEN ranked.branch_id='branch-1' THEN 'B1' ELSE 'B2' END || '-' || printf('%03d',ranked.sequence_number)
  FROM ranked WHERE ranked.id=employees.id
)
WHERE id IN (SELECT id FROM ranked);

UPDATE users
SET login_id=(SELECT e.employee_code FROM employees e WHERE e.id=users.employee_id)
WHERE role='employee' AND employee_id IS NOT NULL AND login_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_login_id
  ON users(login_id)
  WHERE login_id IS NOT NULL;

-- Retire legacy employee-linked scanner permissions; the dedicated operator account is now required.
UPDATE attendance_operator_access
SET revoked_at=COALESCE(revoked_at,CURRENT_TIMESTAMP)
WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS attendance_operator_accounts (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  operator_code TEXT NOT NULL UNIQUE,
  branch_1_access INTEGER NOT NULL DEFAULT 1 CHECK(branch_1_access IN (0,1)),
  branch_2_access INTEGER NOT NULL DEFAULT 1 CHECK(branch_2_access IN (0,1)),
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  revoked_at TEXT,
  CHECK(branch_1_access=1 OR branch_2_access=1)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active_standalone_attendance_operator
  ON attendance_operator_accounts((1))
  WHERE revoked_at IS NULL;
