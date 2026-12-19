-- Encrypted biometric reference descriptors and short-lived, one-use face scan confirmations.
-- Raw live attendance frames are not stored by this feature.
CREATE TABLE IF NOT EXISTS employee_face_templates (
  employee_id TEXT PRIMARY KEY REFERENCES employees(id) ON DELETE CASCADE,
  descriptor_ciphertext TEXT NOT NULL,
  descriptor_iv TEXT NOT NULL,
  model_version TEXT NOT NULL,
  consent_confirmed_at TEXT NOT NULL,
  consent_confirmed_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_employee_face_templates_updated
  ON employee_face_templates(updated_at);

CREATE TABLE IF NOT EXISTS face_scan_challenges (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  employee_id TEXT NOT NULL REFERENCES employees(id),
  actor_user_id TEXT NOT NULL REFERENCES users(id),
  event_type TEXT NOT NULL CHECK(event_type IN ('check_in','check_out')),
  similarity REAL NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_face_scan_challenges_expiry
  ON face_scan_challenges(expires_at,used_at);
