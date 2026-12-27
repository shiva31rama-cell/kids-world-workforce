-- Allow a carefully audited manual attendance path when camera or GPS is unavailable.
-- Real GPS fields stay NULL for manual records; no synthetic coordinates are written.
CREATE TABLE attendance_days_rebuild (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id),
  branch_id TEXT REFERENCES branches(id),
  work_date TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('present','late')),
  check_in_at TEXT NOT NULL,
  check_in_latitude REAL,
  check_in_longitude REAL,
  check_in_accuracy REAL,
  check_in_distance_meters REAL,
  check_in_evidence_key TEXT,
  check_out_at TEXT,
  check_out_latitude REAL,
  check_out_longitude REAL,
  check_out_accuracy REAL,
  check_out_distance_meters REAL,
  check_out_evidence_key TEXT,
  check_in_method TEXT NOT NULL DEFAULT 'face' CHECK(check_in_method IN ('face','manual','legacy')),
  check_in_manual_reason TEXT,
  check_out_method TEXT CHECK(check_out_method IS NULL OR check_out_method IN ('face','manual','legacy')),
  check_out_manual_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(employee_id,work_date),
  CHECK(
    (check_in_method='face' AND check_in_latitude IS NOT NULL AND check_in_longitude IS NOT NULL
      AND check_in_accuracy IS NOT NULL AND check_in_distance_meters IS NOT NULL
      AND check_in_manual_reason IS NULL)
    OR
    (check_in_method='manual' AND check_in_latitude IS NULL AND check_in_longitude IS NULL
      AND check_in_accuracy IS NULL AND check_in_distance_meters IS NULL
      AND length(trim(COALESCE(check_in_manual_reason,'')))>=12)
    OR
    (check_in_method='legacy' AND check_in_manual_reason IS NULL)
  ),
  CHECK(
    (check_out_at IS NULL AND check_out_method IS NULL AND check_out_manual_reason IS NULL
      AND check_out_latitude IS NULL AND check_out_longitude IS NULL
      AND check_out_accuracy IS NULL AND check_out_distance_meters IS NULL)
    OR
    (check_out_at IS NOT NULL AND check_out_method='face'
      AND check_out_latitude IS NOT NULL AND check_out_longitude IS NOT NULL
      AND check_out_accuracy IS NOT NULL AND check_out_distance_meters IS NOT NULL
      AND check_out_manual_reason IS NULL)
    OR
    (check_out_at IS NOT NULL AND check_out_method='manual'
      AND check_out_latitude IS NULL AND check_out_longitude IS NULL
      AND check_out_accuracy IS NULL AND check_out_distance_meters IS NULL
      AND length(trim(COALESCE(check_out_manual_reason,'')))>=12)
    OR
    (check_out_at IS NOT NULL AND check_out_method='legacy' AND check_out_manual_reason IS NULL)
  )
);

INSERT INTO attendance_days_rebuild (
  id,employee_id,branch_id,work_date,state,check_in_at,
  check_in_latitude,check_in_longitude,check_in_accuracy,check_in_distance_meters,
  check_in_evidence_key,check_out_at,check_out_latitude,check_out_longitude,
  check_out_accuracy,check_out_distance_meters,check_out_evidence_key,
  check_in_method,check_in_manual_reason,check_out_method,check_out_manual_reason,
  created_at,updated_at
)
SELECT
  id,employee_id,branch_id,work_date,state,check_in_at,
  check_in_latitude,check_in_longitude,check_in_accuracy,check_in_distance_meters,
  check_in_evidence_key,check_out_at,check_out_latitude,check_out_longitude,
  check_out_accuracy,check_out_distance_meters,check_out_evidence_key,
  CASE WHEN check_in_latitude IS NOT NULL AND check_in_longitude IS NOT NULL
    AND check_in_accuracy IS NOT NULL AND check_in_distance_meters IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM attendance_events ae
      WHERE ae.employee_id=attendance_days.employee_id
        AND ae.branch_id=attendance_days.branch_id
        AND ae.work_date=attendance_days.work_date
        AND ae.event_type='check_in'
        AND json_extract(ae.metadata_json,'$.method')='face-match'
    ) THEN 'face' ELSE 'legacy' END,
  NULL,
  CASE WHEN check_out_at IS NULL THEN NULL
    WHEN check_out_latitude IS NOT NULL AND check_out_longitude IS NOT NULL
      AND check_out_accuracy IS NOT NULL AND check_out_distance_meters IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM attendance_events ae
        WHERE ae.employee_id=attendance_days.employee_id
          AND ae.branch_id=attendance_days.branch_id
          AND ae.work_date=attendance_days.work_date
          AND ae.event_type='check_out'
          AND json_extract(ae.metadata_json,'$.method')='face-match'
      ) THEN 'face'
    ELSE 'legacy' END,
  NULL,
  created_at,updated_at
FROM attendance_days;

DROP TABLE attendance_days;
ALTER TABLE attendance_days_rebuild RENAME TO attendance_days;

CREATE INDEX IF NOT EXISTS idx_attendance_date ON attendance_days(work_date);
CREATE INDEX IF NOT EXISTS idx_attendance_employee_date ON attendance_days(employee_id,work_date);
CREATE INDEX IF NOT EXISTS idx_attendance_branch_date ON attendance_days(branch_id,work_date);
