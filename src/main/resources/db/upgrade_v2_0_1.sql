-- v2.0 → v2.0.1，只扩展预警记录字段，不写入或重置任何演示数据。
USE food_surveillance_db;
SET NAMES utf8mb4;

SET @ddl = IF(EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = DATABASE() AND table_name = 'personal_warning_log'
      AND column_name = 'matched_allergens' AND data_type IN ('char', 'varchar', 'tinytext')
), 'ALTER TABLE personal_warning_log MODIFY COLUMN matched_allergens TEXT NULL COMMENT ''命中就餐者过敏原''', 'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
