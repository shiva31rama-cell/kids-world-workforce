-- Bind each new encrypted face descriptor to its employee, model and enrolled view.
-- Existing descriptors remain version 1 and continue decrypting without AAD.
ALTER TABLE employee_face_templates
  ADD COLUMN encryption_version INTEGER NOT NULL DEFAULT 1
  CHECK(encryption_version IN (1,2));

ALTER TABLE employee_face_samples
  ADD COLUMN encryption_version INTEGER NOT NULL DEFAULT 1
  CHECK(encryption_version IN (1,2));

CREATE INDEX IF NOT EXISTS idx_employee_face_templates_encryption_version
  ON employee_face_templates(encryption_version,model_version);

CREATE INDEX IF NOT EXISTS idx_employee_face_samples_encryption_version
  ON employee_face_samples(encryption_version,model_version);
