-- Store additional employee face views as private media plus separately encrypted descriptors.
-- The employee's main profile image remains the single visible directory image.
CREATE TABLE IF NOT EXISTS employee_face_samples (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  storage_key TEXT NOT NULL UNIQUE,
  view_type TEXT NOT NULL,
  descriptor_ciphertext TEXT NOT NULL,
  descriptor_iv TEXT NOT NULL,
  model_version TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_employee_face_samples_employee
  ON employee_face_samples(employee_id, model_version, view_type);
