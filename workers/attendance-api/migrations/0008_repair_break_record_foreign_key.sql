PRAGMA foreign_keys = OFF;
ALTER TABLE break_records RENAME TO break_records_old;
CREATE TABLE break_records (
  break_id TEXT PRIMARY KEY,
  record_id TEXT NOT NULL REFERENCES service_records(record_id),
  started_at_utc TEXT NOT NULL,
  ended_at_utc TEXT,
  created_at TEXT NOT NULL
);
INSERT INTO break_records SELECT break_id, record_id, started_at_utc, ended_at_utc, created_at FROM break_records_old;
DROP TABLE break_records_old;
PRAGMA foreign_keys = ON;
