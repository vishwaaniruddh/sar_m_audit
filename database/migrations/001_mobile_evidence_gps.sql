-- Apply once only when the original schema was imported before the mobile field app changes.
ALTER TABLE visit_evidence
  ADD COLUMN latitude DECIMAL(10,7) NULL AFTER captured_at,
  ADD COLUMN longitude DECIMAL(10,7) NULL AFTER latitude,
  ADD COLUMN client_upload_id VARCHAR(120) NULL UNIQUE AFTER id;

ALTER TABLE visits
  ADD COLUMN client_visit_id VARCHAR(100) NULL UNIQUE AFTER visit_code;
