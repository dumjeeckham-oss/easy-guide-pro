PRAGMA defer_foreign_keys=TRUE;
CREATE TABLE IF NOT EXISTS "d1_migrations"(
		id         INTEGER PRIMARY KEY AUTOINCREMENT,
		name       TEXT UNIQUE,
		applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
);
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(1,'0001_initial.sql','2026-12-28 09:18:31');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(2,'0002_open_record_guard.sql','2026-12-28 09:18:31');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(3,'0003_first_invitation_email.sql','2026-12-28 09:18:31');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(4,'0004_rates_and_closure_snapshot.sql','2026-12-28 09:18:31');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(5,'0005_holidays.sql','2026-12-28 09:18:32');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(6,'0006_repair_foreign_keys.sql','2026-12-28 09:18:32');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(7,'0007_restore_open_record_unique_index.sql','2026-12-28 09:18:32');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(8,'0008_repair_break_record_foreign_key.sql','2026-12-28 09:18:32');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(9,'0009_attendance_admin_access.sql','2026-12-28 09:18:32');
CREATE TABLE yearly_rates (
  rate_id TEXT PRIMARY KEY,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  billing_rate_won INTEGER,
  base_hourly_wage_won INTEGER,
  weekly_holiday_allowance_won INTEGER,
  annual_leave_allowance_won INTEGER,
  night_holiday_rate_won INTEGER,
  assumptions_note TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
, monthly_service_limit_minutes INTEGER);
CREATE TABLE audit_logs (
  audit_id TEXT PRIMARY KEY,
  actor_uid TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  reason TEXT,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE workers (worker_id TEXT PRIMARY KEY, firebase_uid TEXT UNIQUE, invited_email TEXT, active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)), attendance_enabled INTEGER NOT NULL DEFAULT 0 CHECK (attendance_enabled IN (0, 1)), created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
INSERT INTO "workers" ("worker_id","firebase_uid","invited_email","active","attendance_enabled","created_at","updated_at") VALUES('tHLXze2Z0RJNVx0ZQI2D','540UcfkC51OzGGYclA7GjmnfcyU2','zaq2559a@naver.com',1,1,'2026-12-29T02:43:35.642Z','2026-12-29T02:51:07.276Z');
CREATE TABLE holidays (
  holiday_id TEXT PRIMARY KEY,
  holiday_date TEXT NOT NULL UNIQUE,
  holiday_name TEXT NOT NULL,
  holiday_type TEXT NOT NULL CHECK (holiday_type IN ('legal', 'substitute', 'temporary')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE invitations (
  invitation_id TEXT PRIMARY KEY,
  worker_id TEXT NOT NULL REFERENCES workers(worker_id),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  accepted_at TEXT,
  revoked_at TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  invited_email TEXT
);
INSERT INTO "invitations" ("invitation_id","worker_id","token_hash","expires_at","accepted_at","revoked_at","created_by","created_at","invited_email") VALUES('d554dd1d-5af6-4404-8758-38005d2f41a7','tHLXze2Z0RJNVx0ZQI2D','fb6426ff363e06bad05da0ba1246627613813361eea220187244484b82c9237c','2026-12-30T02:43:37.825Z','2026-12-29T02:51:07.276Z',NULL,'guK1frIqADNwSlG2rWabFx3KFkD2','2026-12-29T02:43:35.642Z','zaq2559a@naver.com');
CREATE TABLE service_records (
  record_id TEXT PRIMARY KEY,
  worker_id TEXT NOT NULL REFERENCES workers(worker_id),
  started_at_utc TEXT NOT NULL,
  ended_at_utc TEXT,
  service_date_kst TEXT NOT NULL,
  break_minutes INTEGER NOT NULL DEFAULT 0 CHECK (break_minutes >= 0),
  status TEXT NOT NULL CHECK (status IN ('open', 'closed', 'corrected')),
  correction_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE monthly_closures (
  closure_id TEXT PRIMARY KEY,
  worker_id TEXT NOT NULL REFERENCES workers(worker_id),
  year_month TEXT NOT NULL,
  closed_at TEXT,
  closed_by TEXT,
  rates_snapshot_json TEXT,
  calculation_status TEXT NOT NULL DEFAULT 'reference_only',
  UNIQUE(worker_id, year_month)
);
CREATE TABLE break_records (
  break_id TEXT PRIMARY KEY,
  record_id TEXT NOT NULL REFERENCES service_records(record_id),
  started_at_utc TEXT NOT NULL,
  ended_at_utc TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE attendance_admin_access (
  admin_uid TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  granted_by TEXT,
  granted_at TEXT NOT NULL,
  revoked_at TEXT,
  updated_at TEXT NOT NULL
);
INSERT INTO "attendance_admin_access" ("admin_uid","email","active","granted_by","granted_at","revoked_at","updated_at") VALUES('guK1frIqADNwSlG2rWabFx3KFkD2','dong100center@naver.com',1,NULL,'2026-12-28 09:18:43',NULL,'2026-12-28 09:18:43');
DELETE FROM sqlite_sequence;
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('d1_migrations',9);
CREATE UNIQUE INDEX idx_workers_firebase_uid_non_null ON workers(firebase_uid) WHERE firebase_uid IS NOT NULL;
CREATE UNIQUE INDEX idx_one_open_service_per_worker
  ON service_records(worker_id) WHERE status = 'open';
CREATE INDEX idx_attendance_admin_access_active
  ON attendance_admin_access(active, email);
