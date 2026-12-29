PRAGMA foreign_keys = OFF;
ALTER TABLE workers RENAME TO workers_old;
CREATE TABLE workers (worker_id TEXT PRIMARY KEY, firebase_uid TEXT UNIQUE, invited_email TEXT, active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)), attendance_enabled INTEGER NOT NULL DEFAULT 0 CHECK (attendance_enabled IN (0, 1)), created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
INSERT INTO workers(worker_id, firebase_uid, active, attendance_enabled, created_at, updated_at) SELECT worker_id, firebase_uid, active, attendance_enabled, created_at, updated_at FROM workers_old;
DROP TABLE workers_old;
PRAGMA foreign_keys = ON;
ALTER TABLE invitations ADD COLUMN invited_email TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_workers_firebase_uid_non_null ON workers(firebase_uid) WHERE firebase_uid IS NOT NULL;
