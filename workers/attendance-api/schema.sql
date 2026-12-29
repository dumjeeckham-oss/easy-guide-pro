PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS workers (
  worker_id TEXT PRIMARY KEY,
  firebase_uid TEXT NOT NULL UNIQUE,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  attendance_enabled INTEGER NOT NULL DEFAULT 0 CHECK (attendance_enabled IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS invitations (
  invitation_id TEXT PRIMARY KEY,
  worker_id TEXT NOT NULL REFERENCES workers(worker_id),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  accepted_at TEXT,
  revoked_at TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS service_records (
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

CREATE INDEX IF NOT EXISTS idx_service_records_worker_date
  ON service_records(worker_id, service_date_kst);
CREATE INDEX IF NOT EXISTS idx_service_records_open
  ON service_records(worker_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_open_service_per_worker
  ON service_records(worker_id) WHERE status = 'open';

CREATE TABLE IF NOT EXISTS break_records (
  break_id TEXT PRIMARY KEY,
  record_id TEXT NOT NULL REFERENCES service_records(record_id),
  started_at_utc TEXT NOT NULL,
  ended_at_utc TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS yearly_rates (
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
);

CREATE INDEX IF NOT EXISTS idx_yearly_rates_effective
  ON yearly_rates(effective_from, effective_to);

CREATE TABLE IF NOT EXISTS monthly_closures (
  closure_id TEXT PRIMARY KEY,
  worker_id TEXT NOT NULL REFERENCES workers(worker_id),
  year_month TEXT NOT NULL,
  closed_at TEXT,
  closed_by TEXT,
  UNIQUE(worker_id, year_month)
);

CREATE TABLE IF NOT EXISTS audit_logs (
  audit_id TEXT PRIMARY KEY,
  actor_uid TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  reason TEXT,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
