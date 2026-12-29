CREATE TABLE IF NOT EXISTS attendance_admin_access (
  admin_uid TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  granted_by TEXT,
  granted_at TEXT NOT NULL,
  revoked_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_attendance_admin_access_active
  ON attendance_admin_access(active, email);
