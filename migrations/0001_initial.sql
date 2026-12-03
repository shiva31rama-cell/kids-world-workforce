PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS store_settings (
 id INTEGER PRIMARY KEY CHECK(id=1), shop_name TEXT NOT NULL DEFAULT 'Kids World',
 timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata', latitude REAL, longitude REAL,
 radius_meters INTEGER NOT NULL DEFAULT 100 CHECK(radius_meters BETWEEN 25 AND 1000),
 max_accuracy_meters INTEGER NOT NULL DEFAULT 35 CHECK(max_accuracy_meters BETWEEN 5 AND 200),
 shift_start TEXT NOT NULL DEFAULT '09:00', late_grace_minutes INTEGER NOT NULL DEFAULT 10,
 weekly_holidays_json TEXT NOT NULL DEFAULT '["Sunday"]', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
INSERT OR IGNORE INTO store_settings (id,shop_name,timezone,radius_meters,max_accuracy_meters,shift_start,late_grace_minutes,weekly_holidays_json,created_at,updated_at)
VALUES (1,'Kids World','Asia/Kolkata',100,35,'09:00',10,'["Sunday"]',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP);

CREATE TABLE IF NOT EXISTS employees (
 id TEXT PRIMARY KEY, employee_code TEXT NOT NULL UNIQUE COLLATE NOCASE,
 full_name TEXT NOT NULL, email TEXT NOT NULL UNIQUE COLLATE NOCASE, phone TEXT,
 designation TEXT NOT NULL DEFAULT 'Employee', joined_on TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','inactive')),
 profile_image_key TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS users (
 id TEXT PRIMARY KEY, employee_id TEXT UNIQUE REFERENCES employees(id),
 email TEXT NOT NULL UNIQUE COLLATE NOCASE, full_name TEXT NOT NULL,
 role TEXT NOT NULL CHECK(role IN ('admin','employee')), password_hash TEXT NOT NULL,
 is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0,1)),
 must_change_password INTEGER NOT NULL DEFAULT 1 CHECK(must_change_password IN (0,1)),
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 token_hash TEXT NOT NULL UNIQUE, expires_at TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS login_attempts (
 ip_hash TEXT PRIMARY KEY, failure_count INTEGER NOT NULL DEFAULT 0,
 window_started_at TEXT NOT NULL, blocked_until TEXT
);
CREATE TABLE IF NOT EXISTS attendance_days (
 id TEXT PRIMARY KEY, employee_id TEXT NOT NULL REFERENCES employees(id),
 work_date TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('present','late')),
 check_in_at TEXT NOT NULL, check_in_latitude REAL NOT NULL, check_in_longitude REAL NOT NULL,
 check_in_accuracy REAL NOT NULL, check_in_distance_meters REAL NOT NULL, check_in_evidence_key TEXT NOT NULL,
 check_out_at TEXT, check_out_latitude REAL, check_out_longitude REAL, check_out_accuracy REAL,
 check_out_distance_meters REAL, check_out_evidence_key TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 UNIQUE(employee_id,work_date)
);
CREATE TABLE IF NOT EXISTS attendance_events (
 id TEXT PRIMARY KEY, employee_id TEXT NOT NULL REFERENCES employees(id), work_date TEXT NOT NULL,
 event_type TEXT NOT NULL CHECK(event_type IN ('check_in','check_out','correction')),
 occurred_at TEXT NOT NULL, latitude REAL, longitude REAL, accuracy_meters REAL, distance_meters REAL,
 evidence_key TEXT, actor_user_id TEXT NOT NULL REFERENCES users(id), metadata_json TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS absence_requests (
 id TEXT PRIMARY KEY, employee_id TEXT NOT NULL REFERENCES employees(id),
 request_type TEXT NOT NULL CHECK(request_type IN ('leave','absence')),
 start_date TEXT NOT NULL, end_date TEXT NOT NULL, reason TEXT NOT NULL, description TEXT,
 evidence_key TEXT, status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
 review_note TEXT, reviewed_by TEXT REFERENCES users(id), reviewed_at TEXT,
 submitted_at TEXT NOT NULL, updated_at TEXT NOT NULL, CHECK(end_date >= start_date)
);
CREATE TABLE IF NOT EXISTS holidays (
 id TEXT PRIMARY KEY, holiday_date TEXT NOT NULL, name TEXT NOT NULL,
 created_by TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL, UNIQUE(holiday_date)
);
CREATE TABLE IF NOT EXISTS audit_events (
 id TEXT PRIMARY KEY, actor_user_id TEXT REFERENCES users(id), actor_name TEXT NOT NULL,
 action TEXT NOT NULL, entity_type TEXT NOT NULL, entity_id TEXT, details_json TEXT NOT NULL DEFAULT '{}',
 created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user_expiry ON sessions(user_id,expires_at);
CREATE INDEX IF NOT EXISTS idx_attendance_date ON attendance_days(work_date);
CREATE INDEX IF NOT EXISTS idx_attendance_employee_date ON attendance_days(employee_id,work_date);
CREATE INDEX IF NOT EXISTS idx_attendance_events_employee_date ON attendance_events(employee_id,work_date);
CREATE INDEX IF NOT EXISTS idx_requests_status_dates ON absence_requests(status,start_date,end_date);
CREATE INDEX IF NOT EXISTS idx_requests_employee ON absence_requests(employee_id,submitted_at);
CREATE INDEX IF NOT EXISTS idx_holidays_date ON holidays(holiday_date);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_events(created_at DESC);
