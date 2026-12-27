-- Idempotency key for face-confirmed attendance. This lets challenge consumption
-- and the attendance event commit in the same D1 batch without duplicate punches.
ALTER TABLE attendance_events ADD COLUMN face_challenge_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_attendance_events_face_challenge
  ON attendance_events(face_challenge_id)
  WHERE face_challenge_id IS NOT NULL;
