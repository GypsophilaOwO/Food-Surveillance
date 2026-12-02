-- ====================================================================
-- P0 安全闭环与多租户权限加固增量迁移脚本（可重复幂等执行）
-- 1. sys_user 新增 stall_id 字段与索引，将演示商户账号 stall_wang 绑定至 1 号档口
-- 2. 将历史明文演示口令 '123456' 统一升级为 Spring Security BCrypt 强哈希
-- 3. 更新 hazard_inspection_log.inspection_status 字段注释以支持四态审批闭环
-- ====================================================================
USE food_surveillance_db;

SET @has_stall_col = (
    SELECT COUNT(*)
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'sys_user'
      AND COLUMN_NAME = 'stall_id'
);
SET @sql_add_stall_col = IF(
    @has_stall_col = 0,
    'ALTER TABLE sys_user ADD COLUMN stall_id BIGINT DEFAULT NULL COMMENT ''绑定负责的餐饮档口ID(仅STALL_STAFF绑定)'' AFTER department',
    'SELECT 1'
);
PREPARE stmt FROM @sql_add_stall_col;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @has_stall_idx = (
    SELECT COUNT(*)
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'sys_user'
      AND INDEX_NAME = 'idx_user_stall'
);
SET @sql_add_stall_idx = IF(
    @has_stall_idx = 0,
    'ALTER TABLE sys_user ADD INDEX idx_user_stall (stall_id)',
    'SELECT 1'
);
PREPARE stmt FROM @sql_add_stall_idx;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 绑定演示商户 stall_wang (王师傅) 至 1 号档口 (川湘家常热炒档)
UPDATE sys_user
SET stall_id = 1
WHERE username = 'stall_wang' AND stall_id IS NULL;

-- 将所有演示明文密码 '123456' 升级为 BCrypt 强哈希
UPDATE sys_user
SET password = '$2a$10$IhqcjprJvyDUT2Qswc/r8.kdzr.X1HR8SsmVqk7EVEyTLFIQAXARW'
WHERE password = '123456';

-- 同步更新巡检状态字段注释（支持 PENDING / SUBMITTED / RECTIFIED / REJECTED / DISMISSED）
ALTER TABLE hazard_inspection_log
    MODIFY COLUMN inspection_status VARCHAR(20) DEFAULT 'PENDING'
    COMMENT '状态: PENDING(待整改), SUBMITTED(商户已提交待复核), RECTIFIED(复核通过已整改), REJECTED(复核驳回需重改), DISMISSED(已复核安全)';
