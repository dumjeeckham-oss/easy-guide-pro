-- 0003 renamed workers while SQLite rewrote dependent references to workers_old.
-- Rebuild only the affected child tables so both fresh and pre-0006 databases converge.
PRAGMA foreign_keys = OFF;
ALTER TABLE invitations RENAME TO invitations_old;
ALTER TABLE service_records RENAME TO service_records_old;
ALTER TABLE monthly_closures RENAME TO monthly_closures_old;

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
INSERT INTO invitations SELECT invitation_id, worker_id, token_hash, expires_at, accepted_at, revoked_at, created_by, created_at, invited_email FROM invitations_old;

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
INSERT INTO service_records SELECT record_id, worker_id, started_at_utc, ended_at_utc, service_date_kst, break_minutes, status, correction_reason, created_at, updated_at FROM service_records_old;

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
INSERT INTO monthly_closures SELECT closure_id, worker_id, year_month, closed_at, closed_by, rates_snapshot_json, calculation_status FROM monthly_closures_old;

DROP TABLE invitations_old;
DROP TABLE service_records_old;
DROP TABLE monthly_closures_old;
PRAGMA foreign_keys = ON;
