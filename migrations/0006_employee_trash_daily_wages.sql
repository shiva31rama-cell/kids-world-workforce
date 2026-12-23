-- Employee archive/trash metadata, holiday soft-delete metadata and per-employee daily wage.
-- Existing rows remain active with a zero daily wage until the Admin sets a rate.
ALTER TABLE employees ADD COLUMN daily_wage_paise INTEGER NOT NULL DEFAULT 0;
ALTER TABLE employees ADD COLUMN deleted_at TEXT;
ALTER TABLE employees ADD COLUMN deleted_by TEXT REFERENCES users(id);

ALTER TABLE holidays ADD COLUMN deleted_at TEXT;
ALTER TABLE holidays ADD COLUMN deleted_by TEXT REFERENCES users(id);

CREATE INDEX IF NOT EXISTS idx_employees_deleted_at
  ON employees(deleted_at, status);
CREATE INDEX IF NOT EXISTS idx_holidays_deleted_at
  ON holidays(deleted_at, holiday_date);
