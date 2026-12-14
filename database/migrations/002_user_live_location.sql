ALTER TABLE users
  ADD COLUMN last_latitude DECIMAL(10, 7) NULL AFTER region,
  ADD COLUMN last_longitude DECIMAL(10, 7) NULL AFTER last_latitude,
  ADD COLUMN last_accuracy DECIMAL(8, 2) NULL AFTER last_longitude,
  ADD COLUMN last_location_at DATETIME NULL AFTER last_accuracy,
  ADD COLUMN last_site_id VARCHAR(64) NULL AFTER last_location_at;
