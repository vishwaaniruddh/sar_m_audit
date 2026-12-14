CREATE DATABASE IF NOT EXISTS sarmaudit
  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE sarmaudit;

CREATE TABLE IF NOT EXISTS roles (
  id TINYINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(32) NOT NULL UNIQUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT IGNORE INTO roles (name) VALUES ('admin'), ('manager'), ('housekeeper'), ('technician');

CREATE TABLE IF NOT EXISTS customers (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(160) NOT NULL UNIQUE,
  activity_status ENUM('active','inactive') NOT NULL DEFAULT 'active',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS banks (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(160) NOT NULL UNIQUE,
  activity_status ENUM('active','inactive') NOT NULL DEFAULT 'active',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS users (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  role_id TINYINT UNSIGNED NOT NULL,
  full_name VARCHAR(160) NOT NULL,
  email VARCHAR(190) NOT NULL UNIQUE,
  phone VARCHAR(32) NULL,
  password_hash VARCHAR(255) NOT NULL,
  region VARCHAR(100) NULL,
  last_latitude DECIMAL(10, 7) NULL,
  last_longitude DECIMAL(10, 7) NULL,
  last_accuracy DECIMAL(8, 2) NULL,
  last_location_at DATETIME NULL,
  last_site_id VARCHAR(64) NULL,
  activity_status ENUM('active','inactive') NOT NULL DEFAULT 'active',
  last_login_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_users_role FOREIGN KEY (role_id) REFERENCES roles(id),
  INDEX idx_users_role_status (role_id, activity_status)
);

CREATE TABLE IF NOT EXISTS api_tokens (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  token_hash CHAR(64) NOT NULL UNIQUE,
  device_name VARCHAR(120) NOT NULL,
  expires_at DATETIME NOT NULL,
  last_used_at DATETIME NULL,
  revoked_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_api_tokens_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_api_tokens_user_expiry (user_id, expires_at, revoked_at)
);

CREATE TABLE IF NOT EXISTS sites (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  site_id VARCHAR(80) NOT NULL UNIQUE,
  site_code VARCHAR(80) NOT NULL,
  city VARCHAR(100) NOT NULL,
  state VARCHAR(100) NOT NULL,
  pincode VARCHAR(16) NULL,
  address VARCHAR(500) NOT NULL,
  customer_id BIGINT UNSIGNED NOT NULL,
  bank_id BIGINT UNSIGNED NOT NULL,
  activity_status ENUM('active','inactive') NOT NULL DEFAULT 'active',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_sites_customer FOREIGN KEY (customer_id) REFERENCES customers(id),
  CONSTRAINT fk_sites_bank FOREIGN KEY (bank_id) REFERENCES banks(id),
  INDEX idx_sites_location (state, city),
  INDEX idx_sites_customer_bank (customer_id, bank_id),
  INDEX idx_sites_status (activity_status)
);

CREATE TABLE IF NOT EXISTS site_assignments (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  site_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  assigned_by BIGINT UNSIGNED NOT NULL,
  starts_on DATE NOT NULL,
  ends_on DATE NULL,
  activity_status ENUM('active','inactive') NOT NULL DEFAULT 'active',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_assignments_site FOREIGN KEY (site_id) REFERENCES sites(id),
  CONSTRAINT fk_assignments_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_assignments_assigned_by FOREIGN KEY (assigned_by) REFERENCES users(id),
  INDEX idx_assignments_user_dates (user_id, starts_on, ends_on),
  INDEX idx_assignments_site_status (site_id, activity_status)
);

CREATE TABLE IF NOT EXISTS checklist_templates (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(160) NOT NULL,
  version INT UNSIGNED NOT NULL DEFAULT 1,
  activity_status ENUM('active','inactive') NOT NULL DEFAULT 'active',
  created_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_checklist_created_by FOREIGN KEY (created_by) REFERENCES users(id),
  UNIQUE KEY uq_checklist_version (name, version)
);

CREATE TABLE IF NOT EXISTS checklist_questions (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  template_id BIGINT UNSIGNED NOT NULL,
  category VARCHAR(120) NOT NULL,
  question_text VARCHAR(500) NOT NULL,
  response_type ENUM('pass_fail','yes_no','text','number') NOT NULL DEFAULT 'pass_fail',
  photo_required BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  activity_status ENUM('active','inactive') NOT NULL DEFAULT 'active',
  CONSTRAINT fk_questions_template FOREIGN KEY (template_id) REFERENCES checklist_templates(id),
  INDEX idx_questions_template_order (template_id, sort_order)
);

CREATE TABLE IF NOT EXISTS visits (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  visit_code VARCHAR(80) NOT NULL UNIQUE,
  client_visit_id VARCHAR(100) NULL UNIQUE,
  site_id BIGINT UNSIGNED NOT NULL,
  auditor_id BIGINT UNSIGNED NOT NULL,
  checklist_template_id BIGINT UNSIGNED NOT NULL,
  visit_status ENUM('in_progress','submitted','approved','escalated') NOT NULL DEFAULT 'in_progress',
  check_in_at DATETIME NULL,
  check_out_at DATETIME NULL,
  check_in_lat DECIMAL(10,7) NULL,
  check_in_lng DECIMAL(10,7) NULL,
  check_out_lat DECIMAL(10,7) NULL,
  check_out_lng DECIMAL(10,7) NULL,
  incident_reported BOOLEAN NOT NULL DEFAULT FALSE,
  incident_notes TEXT NULL,
  selfie_path VARCHAR(500) NULL,
  submitted_at DATETIME NULL,
  reviewed_by BIGINT UNSIGNED NULL,
  reviewed_at DATETIME NULL,
  review_notes TEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_visits_site FOREIGN KEY (site_id) REFERENCES sites(id),
  CONSTRAINT fk_visits_auditor FOREIGN KEY (auditor_id) REFERENCES users(id),
  CONSTRAINT fk_visits_template FOREIGN KEY (checklist_template_id) REFERENCES checklist_templates(id),
  CONSTRAINT fk_visits_reviewer FOREIGN KEY (reviewed_by) REFERENCES users(id),
  INDEX idx_visits_site_time (site_id, check_in_at),
  INDEX idx_visits_auditor_time (auditor_id, check_in_at),
  INDEX idx_visits_status_time (visit_status, submitted_at)
);

CREATE TABLE IF NOT EXISTS visit_answers (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  visit_id BIGINT UNSIGNED NOT NULL,
  question_id BIGINT UNSIGNED NOT NULL,
  answer_value VARCHAR(1000) NULL,
  result ENUM('pass','fail','not_applicable') NULL,
  notes TEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_answers_visit FOREIGN KEY (visit_id) REFERENCES visits(id) ON DELETE CASCADE,
  CONSTRAINT fk_answers_question FOREIGN KEY (question_id) REFERENCES checklist_questions(id),
  UNIQUE KEY uq_visit_question (visit_id, question_id)
);

CREATE TABLE IF NOT EXISTS visit_evidence (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  client_upload_id VARCHAR(120) NULL UNIQUE,
  visit_answer_id BIGINT UNSIGNED NULL,
  visit_id BIGINT UNSIGNED NOT NULL,
  file_path VARCHAR(500) NOT NULL,
  original_name VARCHAR(255) NULL,
  mime_type VARCHAR(100) NOT NULL,
  file_size BIGINT UNSIGNED NOT NULL,
  captured_at DATETIME NULL,
  latitude DECIMAL(10,7) NULL,
  longitude DECIMAL(10,7) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_evidence_answer FOREIGN KEY (visit_answer_id) REFERENCES visit_answers(id) ON DELETE SET NULL,
  CONSTRAINT fk_evidence_visit FOREIGN KEY (visit_id) REFERENCES visits(id) ON DELETE CASCADE,
  INDEX idx_evidence_visit (visit_id)
);

CREATE TABLE IF NOT EXISTS audit_log (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  actor_id BIGINT UNSIGNED NULL,
  action VARCHAR(100) NOT NULL,
  entity_type VARCHAR(80) NOT NULL,
  entity_id BIGINT UNSIGNED NULL,
  details JSON NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_audit_actor FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE SET NULL,
  INDEX idx_audit_entity (entity_type, entity_id),
  INDEX idx_audit_created (created_at)
);

-- Checklist question seeds based on the supplied field audit presentation.
INSERT INTO checklist_templates (id, name, version, activity_status)
VALUES (1, 'ATM site inspection', 1, 'active')
ON DUPLICATE KEY UPDATE name = VALUES(name);

INSERT INTO checklist_questions (template_id, category, question_text, response_type, photo_required, sort_order, activity_status)
SELECT 1, seed.category, seed.question_text, seed.response_type, seed.photo_required, seed.sort_order, 'active'
FROM (
  SELECT 'ATM & equipment' category, 'ATM machine condition' question_text, 'pass_fail' response_type, 1 photo_required, 1 sort_order UNION ALL
  SELECT 'Housekeeping', 'Housekeeping completed', 'pass_fail', 1, 2 UNION ALL
  SELECT 'ATM & equipment', 'Air conditioning working', 'pass_fail', 1, 3 UNION ALL
  SELECT 'Power & backup', 'UPS operational', 'pass_fail', 1, 4 UNION ALL
  SELECT 'Power & backup', 'UPS batteries healthy', 'pass_fail', 1, 5 UNION ALL
  SELECT 'Lighting & facilities', 'Lobby light working', 'pass_fail', 1, 6 UNION ALL
  SELECT 'Lighting & facilities', 'Steel dustbin present', 'pass_fail', 1, 7 UNION ALL
  SELECT 'Lighting & facilities', 'Door mat in place', 'pass_fail', 0, 8 UNION ALL
  SELECT 'Access & security', 'Entry door condition', 'pass_fail', 1, 9 UNION ALL
  SELECT 'Access & security', 'Rolling shutter working', 'pass_fail', 1, 10 UNION ALL
  SELECT 'Access & security', 'Backroom door lock secure', 'pass_fail', 1, 11 UNION ALL
  SELECT 'Signage', 'Signage board light', 'pass_fail', 1, 12 UNION ALL
  SELECT 'Signage', 'Lollypop sign working', 'pass_fail', 0, 13 UNION ALL
  SELECT 'Access & security', 'Panic switch operational', 'pass_fail', 1, 14 UNION ALL
  SELECT 'Incident reporting', 'Any incident at site?', 'yes_no', 0, 15 UNION ALL
  SELECT 'Visit proof', 'Selfie verification', 'yes_no', 1, 16
) seed
WHERE NOT EXISTS (
  SELECT 1 FROM checklist_questions q
  WHERE q.template_id = 1 AND q.question_text = seed.question_text
);
