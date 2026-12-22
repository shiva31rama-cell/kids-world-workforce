-- Two branch workspaces in one D1 database. Existing unassigned employee history is preserved
-- with NULL branch_id until an administrator assigns the employee for the first time.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS branches (
  id TEXT PRIMARY KEY, branch_key TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0,1)),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
INSERT OR IGNORE INTO branches(id,branch_key,name,is_active,created_at,updated_at)
VALUES ('branch-1','BRANCH-1','Branch 1',1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP),
       ('branch-2','BRANCH-2','Branch 2',1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP);

CREATE TABLE IF NOT EXISTS branch_settings (
  branch_id TEXT PRIMARY KEY REFERENCES branches(id),
  shop_name TEXT NOT NULL DEFAULT 'Kids World', timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  latitude REAL, longitude REAL,
  radius_meters INTEGER NOT NULL DEFAULT 100 CHECK(radius_meters BETWEEN 25 AND 1000),
  max_accuracy_meters INTEGER NOT NULL DEFAULT 35 CHECK(max_accuracy_meters BETWEEN 5 AND 200),
  shift_start TEXT NOT NULL DEFAULT '09:00', late_grace_minutes INTEGER NOT NULL DEFAULT 10,
  weekly_holidays_json TEXT NOT NULL DEFAULT '["Sunday"]', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
INSERT OR IGNORE INTO branch_settings(branch_id,shop_name,timezone,latitude,longitude,radius_meters,max_accuracy_meters,shift_start,late_grace_minutes,weekly_holidays_json,created_at,updated_at)
SELECT 'branch-1',shop_name,timezone,latitude,longitude,radius_meters,max_accuracy_meters,shift_start,late_grace_minutes,weekly_holidays_json,created_at,updated_at FROM store_settings WHERE id=1;
INSERT OR IGNORE INTO branch_settings(branch_id,shop_name,timezone,latitude,longitude,radius_meters,max_accuracy_meters,shift_start,late_grace_minutes,weekly_holidays_json,created_at,updated_at)
SELECT 'branch-2',shop_name,timezone,latitude,longitude,radius_meters,max_accuracy_meters,shift_start,late_grace_minutes,weekly_holidays_json,created_at,updated_at FROM store_settings WHERE id=1;

ALTER TABLE employees ADD COLUMN branch_id TEXT REFERENCES branches(id);
ALTER TABLE attendance_days ADD COLUMN branch_id TEXT REFERENCES branches(id);
ALTER TABLE attendance_events ADD COLUMN branch_id TEXT REFERENCES branches(id);
ALTER TABLE absence_requests ADD COLUMN branch_id TEXT REFERENCES branches(id);
ALTER TABLE audit_events ADD COLUMN branch_id TEXT REFERENCES branches(id);
ALTER TABLE face_scan_challenges ADD COLUMN branch_id TEXT REFERENCES branches(id);
ALTER TABLE attendance_data_deletion_logs ADD COLUMN branch_id TEXT REFERENCES branches(id);

CREATE TABLE IF NOT EXISTS employee_branch_history (
  id TEXT PRIMARY KEY, employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  from_branch_id TEXT REFERENCES branches(id), to_branch_id TEXT NOT NULL REFERENCES branches(id),
  changed_by TEXT NOT NULL REFERENCES users(id), changed_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_employees_branch_status ON employees(branch_id,status,deleted_at);
CREATE INDEX IF NOT EXISTS idx_employee_branch_history_employee_changed ON employee_branch_history(employee_id,changed_at);
CREATE INDEX IF NOT EXISTS idx_attendance_branch_date ON attendance_days(branch_id,work_date);
CREATE INDEX IF NOT EXISTS idx_attendance_events_branch_date ON attendance_events(branch_id,work_date);
CREATE INDEX IF NOT EXISTS idx_requests_branch_dates ON absence_requests(branch_id,status,start_date,end_date);
CREATE INDEX IF NOT EXISTS idx_audit_branch_created ON audit_events(branch_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_face_challenges_branch ON face_scan_challenges(branch_id,expires_at,used_at);
CREATE INDEX IF NOT EXISTS idx_deletions_branch_date ON attendance_data_deletion_logs(branch_id,deleted_at DESC);

-- Keep the legacy global holiday table untouched; copy each existing holiday into both branches.
CREATE TABLE IF NOT EXISTS branch_holidays (
  id TEXT PRIMARY KEY, branch_id TEXT NOT NULL REFERENCES branches(id),
  holiday_date TEXT NOT NULL, name TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL,
  deleted_at TEXT, deleted_by TEXT REFERENCES users(id), UNIQUE(branch_id,holiday_date)
);
INSERT OR IGNORE INTO branch_holidays(id,branch_id,holiday_date,name,created_by,created_at,deleted_at,deleted_by)
SELECT 'branch-1-'||id,'branch-1',holiday_date,name,created_by,created_at,deleted_at,deleted_by FROM holidays;
INSERT OR IGNORE INTO branch_holidays(id,branch_id,holiday_date,name,created_by,created_at,deleted_at,deleted_by)
SELECT 'branch-2-'||id,'branch-2',holiday_date,name,created_by,created_at,deleted_at,deleted_by FROM holidays;
CREATE INDEX IF NOT EXISTS idx_branch_holidays_date ON branch_holidays(branch_id,holiday_date,deleted_at);