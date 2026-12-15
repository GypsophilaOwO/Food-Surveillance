-- v2.0.1 巡检增量更新。保留现有数据，历史记录的新字段均为 NULL。
USE food_surveillance_db;

SET @ddl = IF(EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = DATABASE() AND table_name = 'hazard_inspection_log' AND column_name = 'request_key'
), 'SELECT 1', 'ALTER TABLE hazard_inspection_log ADD COLUMN request_key CHAR(64) NULL');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @ddl = IF(EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = DATABASE() AND table_name = 'hazard_inspection_log' AND column_name = 'input_hash'
), 'SELECT 1', 'ALTER TABLE hazard_inspection_log ADD COLUMN input_hash CHAR(64) NULL');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @ddl = IF(EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = DATABASE() AND table_name = 'hazard_inspection_log' AND column_name = 'inspection_source'
), 'SELECT 1', 'ALTER TABLE hazard_inspection_log ADD COLUMN inspection_source VARCHAR(16) NULL');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @ddl = IF(EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = DATABASE() AND table_name = 'hazard_inspection_log' AND column_name = 'inspection_evidence'
), 'SELECT 1', 'ALTER TABLE hazard_inspection_log ADD COLUMN inspection_evidence TEXT NULL');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @ddl = IF(EXISTS (
    SELECT 1 FROM information_schema.statistics
    WHERE table_schema = DATABASE() AND table_name = 'hazard_inspection_log' AND index_name = 'uk_insp_request'
), 'SELECT 1', 'ALTER TABLE hazard_inspection_log ADD UNIQUE KEY uk_insp_request (request_key)');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
