-- Employee documents, revocable QR credentials and operator grants.
CREATE TABLE IF NOT EXISTS employee_documents (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id),
  storage_key TEXT NOT NULL UNIQUE,
  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK(size_bytes BETWEEN 1 AND 5242880),
  uploaded_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_employee_documents_employee ON employee_documents(employee_id,created_at DESC);

CREATE TABLE IF NOT EXISTS employee_qr_credentials (
  employee_id TEXT PRIMARY KEY REFERENCES employees(id),
  token_hash TEXT NOT NULL UNIQUE,
  issued_at TEXT NOT NULL,
  revoked_at TEXT
);
CREATE TABLE IF NOT EXISTS attendance_operator_access (
  user_id TEXT PRIMARY KEY REFERENCES users(id),
  granted_by TEXT NOT NULL REFERENCES users(id),
  granted_at TEXT NOT NULL,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_operator_access_active ON attendance_operator_access(revoked_at,user_id);

-- Centralized QR attendance stores no event photo. Preserve all legacy data while
-- making old evidence-reference columns nullable for new QR-created events.
DROP INDEX IF EXISTS idx_attendance_date;
DROP INDEX IF EXISTS idx_attendance_employee_date;
ALTER TABLE attendance_days RENAME TO attendance_days_legacy;
CREATE TABLE attendance_days (
 id TEXT PRIMARY KEY, employee_id TEXT NOT NULL REFERENCES employees(id),
 work_date TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('present','late')),
 check_in_at TEXT NOT NULL, check_in_latitude REAL NOT NULL, check_in_longitude REAL NOT NULL,
 check_in_accuracy REAL NOT NULL, check_in_distance_meters REAL NOT NULL, check_in_evidence_key TEXT,
 check_out_at TEXT, check_out_latitude REAL, check_out_longitude REAL, check_out_accuracy REAL,
 check_out_distance_meters REAL, check_out_evidence_key TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 UNIQUE(employee_id,work_date)
);
INSERT INTO attendance_days SELECT * FROM attendance_days_legacy;
DROP TABLE attendance_days_legacy;
CREATE INDEX IF NOT EXISTS idx_attendance_date ON attendance_days(work_date);
CREATE INDEX IF NOT EXISTS idx_attendance_employee_date ON attendance_days(employee_id,work_date);
