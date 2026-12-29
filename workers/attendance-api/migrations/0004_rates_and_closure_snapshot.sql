ALTER TABLE yearly_rates ADD COLUMN monthly_service_limit_minutes INTEGER;
ALTER TABLE monthly_closures ADD COLUMN rates_snapshot_json TEXT;
ALTER TABLE monthly_closures ADD COLUMN calculation_status TEXT NOT NULL DEFAULT 'reference_only';
