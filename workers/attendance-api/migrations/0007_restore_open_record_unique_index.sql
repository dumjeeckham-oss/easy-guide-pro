CREATE UNIQUE INDEX IF NOT EXISTS idx_one_open_service_per_worker
  ON service_records(worker_id) WHERE status = 'open';
