-- ====================================================================
-- 中美双域（CN / US）物理隔离字段与索引增量迁移脚本 (兼容 MySQL 8.x / 9.x)
-- ====================================================================
USE food_surveillance_db;

SET @col_stall = (
    SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = 'food_surveillance_db' AND TABLE_NAME = 'canteen_stall' AND COLUMN_NAME = 'data_domain'
);
SET @sql_stall = IF(@col_stall = 0,
    'ALTER TABLE canteen_stall ADD COLUMN data_domain VARCHAR(16) NOT NULL DEFAULT ''CN'' COMMENT ''数据域: CN(中方中餐), US(美方OFF原生)'' AFTER status',
    'SELECT ''canteen_stall.data_domain already exists''');
PREPARE s1 FROM @sql_stall; EXECUTE s1; DEALLOCATE PREPARE s1;

SET @col_dish = (
    SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = 'food_surveillance_db' AND TABLE_NAME = 'food_dish' AND COLUMN_NAME = 'data_domain'
);
SET @sql_dish = IF(@col_dish = 0,
    'ALTER TABLE food_dish ADD COLUMN data_domain VARCHAR(16) NOT NULL DEFAULT ''CN'' COMMENT ''数据域: CN(中方中餐), US(美方OFF原生)'' AFTER status',
    'SELECT ''food_dish.data_domain already exists''');
PREPARE s2 FROM @sql_dish; EXECUTE s2; DEALLOCATE PREPARE s2;

SET @idx_stall = (
    SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = 'food_surveillance_db' AND TABLE_NAME = 'canteen_stall' AND INDEX_NAME = 'idx_stall_domain'
);
SET @sql_idx_stall = IF(@idx_stall = 0,
    'ALTER TABLE canteen_stall ADD INDEX idx_stall_domain (data_domain)',
    'SELECT ''idx_stall_domain exists''');
PREPARE s3 FROM @sql_idx_stall; EXECUTE s3; DEALLOCATE PREPARE s3;

SET @idx_dish = (
    SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = 'food_surveillance_db' AND TABLE_NAME = 'food_dish' AND INDEX_NAME = 'idx_dish_domain_status'
);
SET @sql_idx_dish = IF(@idx_dish = 0,
    'ALTER TABLE food_dish ADD INDEX idx_dish_domain_status (data_domain, status, id)',
    'SELECT ''idx_dish_domain_status exists''');
PREPARE s4 FROM @sql_idx_dish; EXECUTE s4; DEALLOCATE PREPARE s4;
