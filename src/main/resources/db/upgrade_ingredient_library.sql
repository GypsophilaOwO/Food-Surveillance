-- 旧版本兼容迁移。自 v2.0.1 起仅补齐表结构，不通过固定主键改写已有业务数据。
-- 全量演示数据仅在新演示库使用 python dl_service/ingest_dual_domain_data.py --apply-demo 导入。
USE food_surveillance_db;
SET NAMES utf8mb4;

SET @col_ac := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'food_ingredient' AND COLUMN_NAME = 'allergen_code');
SET @sql_ac := IF(@col_ac = 0, 'ALTER TABLE food_ingredient ADD COLUMN allergen_code VARCHAR(16) NULL COMMENT ''GB 7718-2025 强制致敏原代码(A01~A08)'' AFTER common_allergen', 'SELECT 1');
PREPARE stmt FROM @sql_ac; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_ct := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'food_ingredient' AND COLUMN_NAME = 'clinical_tags');
SET @sql_ct := IF(@col_ct = 0, 'ALTER TABLE food_ingredient ADD COLUMN clinical_tags VARCHAR(200) NULL COMMENT ''临床与代谢风控标签(逗号分隔)'' AFTER allergen_code', 'SELECT 1');
PREPARE stmt FROM @sql_ct; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_en := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'food_ingredient' AND COLUMN_NAME = 'additive_e_number');
SET @sql_en := IF(@col_en = 0, 'ALTER TABLE food_ingredient ADD COLUMN additive_e_number VARCHAR(32) NULL COMMENT ''关联国标/国际添加剂E编码'' AFTER clinical_tags', 'SELECT 1');
PREPARE stmt FROM @sql_en; EXECUTE stmt; DEALLOCATE PREPARE stmt;
