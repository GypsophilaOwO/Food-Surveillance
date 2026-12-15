-- 旧版本兼容迁移。自 v2.0.1 起仅补齐表结构，不通过固定主键改写已有业务数据。
-- 全量演示数据仅在新演示库使用 python dl_service/ingest_dual_domain_data.py --apply-demo 导入。
USE food_surveillance_db;
SET NAMES utf8mb4;

-- -----------------------------------------------------------------------------
-- [P0-1] 1. 幂等扩展 food_dish 营养指标字段 (kcal / protein / fat / sodium / sugar)
-- -----------------------------------------------------------------------------
SET @c_energy_kcal := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'food_dish' AND COLUMN_NAME = 'energy_kcal');
SET @s_energy_kcal := IF(@c_energy_kcal = 0, 'ALTER TABLE food_dish ADD COLUMN energy_kcal DECIMAL(7,1) NULL COMMENT ''参考热量(kcal/100g)''', 'SELECT 1');
PREPARE stmt FROM @s_energy_kcal; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @c_protein_g := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'food_dish' AND COLUMN_NAME = 'protein_g');
SET @s_protein_g := IF(@c_protein_g = 0, 'ALTER TABLE food_dish ADD COLUMN protein_g DECIMAL(6,1) NULL COMMENT ''参考蛋白质(g/100g)''', 'SELECT 1');
PREPARE stmt FROM @s_protein_g; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @c_fat_g := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'food_dish' AND COLUMN_NAME = 'fat_g');
SET @s_fat_g := IF(@c_fat_g = 0, 'ALTER TABLE food_dish ADD COLUMN fat_g DECIMAL(6,1) NULL COMMENT ''参考脂肪(g/100g)''', 'SELECT 1');
PREPARE stmt FROM @s_fat_g; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @c_sodium_mg := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'food_dish' AND COLUMN_NAME = 'sodium_mg');
SET @s_sodium_mg := IF(@c_sodium_mg = 0, 'ALTER TABLE food_dish ADD COLUMN sodium_mg DECIMAL(7,1) NULL COMMENT ''参考钠含量(mg/100g)''', 'SELECT 1');
PREPARE stmt FROM @s_sodium_mg; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @c_sugar_g := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'food_dish' AND COLUMN_NAME = 'sugar_g');
SET @s_sugar_g := IF(@c_sugar_g = 0, 'ALTER TABLE food_dish ADD COLUMN sugar_g DECIMAL(6,1) NULL COMMENT ''参考糖含量(g/100g)''', 'SELECT 1');
PREPARE stmt FROM @s_sugar_g; EXECUTE stmt; DEALLOCATE PREPARE stmt;

CREATE TABLE IF NOT EXISTS user_health_member (
    id BIGINT NOT NULL AUTO_INCREMENT COMMENT '家庭成员健康档案主键ID',
    owner_user_id BIGINT NOT NULL COMMENT '所属账号用户ID (sys_user.id)',
    member_name VARCHAR(50) NOT NULL COMMENT '成员姓名/称呼 (如 张爸爸 / 宝宝)',
    relation VARCHAR(30) NOT NULL DEFAULT '家庭成员' COMMENT '关系 (本人/父母/配偶/子女/关怀对象)',
    allergens VARCHAR(255) COMMENT '常见过敏原清单 (逗号分隔)',
    chronic_conditions VARCHAR(255) COMMENT '慢性代谢病指标 (逗号分隔)',
    metabolic_traits VARCHAR(255) COMMENT '遗传与特异代谢特质',
    current_medications VARCHAR(500) COMMENT '近期/长期服用药物 (NMPA 药食冲突联动)',
    dietary_preference VARCHAR(255) COMMENT '饮食偏好与忌口要求',
    emergency_contact VARCHAR(50) COMMENT '紧急联系人姓名',
    emergency_phone VARCHAR(20) COMMENT '紧急联系电话',
    update_time DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '最后更新时间',
    PRIMARY KEY (id),
    KEY idx_member_owner (owner_user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='同账号多成员/家庭关怀健康档案表';
