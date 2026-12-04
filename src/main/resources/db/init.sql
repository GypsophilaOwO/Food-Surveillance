-- ====================================================================
-- 基于成分交叉检测的食品安全隐患识别与个性化预警系统 (FoodSurveillance)
-- 数据库初始化脚本 (兼容 MySQL 9.4 / MySQL 8.x / DBeaver)
-- ====================================================================

CREATE DATABASE IF NOT EXISTS food_surveillance_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE food_surveillance_db;

-- 1. 系统用户表 (消费者、商家、监管管理员)
CREATE TABLE IF NOT EXISTS sys_user (
    id BIGINT NOT NULL AUTO_INCREMENT COMMENT '主键ID',
    username VARCHAR(50) NOT NULL COMMENT '登录账号',
    password VARCHAR(100) NOT NULL COMMENT '密码(BCrypt强哈希存储)',
    real_name VARCHAR(50) COMMENT '姓名',
    role VARCHAR(20) NOT NULL DEFAULT 'STUDENT' COMMENT '角色: STUDENT(消费者/学生), TEACHER(教工/居民), STALL_STAFF(餐饮商户/档口店员), ADMIN(监管管理员)',
    email VARCHAR(100) COMMENT '邮箱',
    phone VARCHAR(20) COMMENT '电话',
    department VARCHAR(100) COMMENT '所属机构/部门/地址',
    stall_id BIGINT DEFAULT NULL COMMENT '绑定负责的餐饮档口ID(仅STALL_STAFF绑定，用于多租户隔离)',
    create_time DATETIME DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
    PRIMARY KEY (id),
    UNIQUE KEY uk_username (username),
    KEY idx_user_stall (stall_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='系统用户表';

-- 工作岗位管理表 (新增与删除岗位仅 ADMIN 角色允许)
CREATE TABLE IF NOT EXISTS job_position (
    id BIGINT NOT NULL AUTO_INCREMENT COMMENT '岗位ID',
    title VARCHAR(100) NOT NULL COMMENT '岗位名称',
    department VARCHAR(100) COMMENT '所属部门',
    description TEXT COMMENT '岗位描述',
    requirements TEXT COMMENT '任职要求',
    salary_range VARCHAR(100) COMMENT '薪资范围',
    location VARCHAR(150) COMMENT '工作地点',
    create_time DATETIME DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
    PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='工作岗位表';

-- 2. 消费者/用户个性化健康与代谢档案表
CREATE TABLE IF NOT EXISTS user_health_profile (
    id BIGINT NOT NULL AUTO_INCREMENT COMMENT '主键ID',
    user_id BIGINT NOT NULL COMMENT '关联用户ID',
    allergens VARCHAR(500) COMMENT '过敏原清单(逗号隔开): 花生,海鲜,牛奶,大豆,芒果等',
    chronic_conditions VARCHAR(500) COMMENT '慢性健康/代谢指标: 高尿酸/痛风,糖尿病,高血压',
    metabolic_traits VARCHAR(500) COMMENT '代谢特质: 乳糖不耐受,蚕豆病(G6PD缺乏症)',
    dietary_preference VARCHAR(255) COMMENT '饮食偏好: 清淡,低糖,低嘌呤',
    emergency_contact VARCHAR(50) COMMENT '紧急联系人',
    emergency_phone VARCHAR(20) COMMENT '紧急联系电话',
    update_time DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
    PRIMARY KEY (id),
    UNIQUE KEY uk_user_id (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='消费者个性化健康档案表';

-- 3. 餐饮商户与档口信息表
CREATE TABLE IF NOT EXISTS canteen_stall (
    id BIGINT NOT NULL AUTO_INCREMENT COMMENT '主键ID',
    canteen_name VARCHAR(100) NOT NULL COMMENT '所属餐饮中心/商圈/食堂 (如: 汇食街美食品鉴区, 第一学生食堂)',
    stall_name VARCHAR(100) NOT NULL COMMENT '商户档口名称 (如: 川湘风味小炒, 潮汕海鲜砂锅粥, 轻食沙拉工坊)',
    manager_name VARCHAR(50) COMMENT '负责人',
    contact_phone VARCHAR(20) COMMENT '联系电话',
    hygiene_score DECIMAL(5,2) DEFAULT 95.00 COMMENT '卫生综合评级分(0-100)',
    safety_grade VARCHAR(10) DEFAULT 'A' COMMENT '安全等级: A, B, C',
    status INT DEFAULT 1 COMMENT '营业状态: 1-正常, 0-整顿',
    data_domain VARCHAR(16) NOT NULL DEFAULT 'CN' COMMENT '数据域: CN(中方餐饮), US(美方OFF原生)',
    create_time DATETIME DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
    PRIMARY KEY (id),
    KEY idx_stall_domain (data_domain)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='餐饮商户与档口信息表';

-- 4. 成分/食材/添加剂库表
CREATE TABLE IF NOT EXISTS food_ingredient (
    id BIGINT NOT NULL AUTO_INCREMENT COMMENT '主键ID',
    name VARCHAR(100) NOT NULL COMMENT '成分/添加剂名称',
    category VARCHAR(50) NOT NULL COMMENT '分类: 原料蔬菜, 水产海鲜, 肉禽蛋类, 豆制品, 食品添加剂, 坚果谷物, 乳制品',
    hazard_level INT DEFAULT 0 COMMENT '基础隐患等级: 0安全, 1微敏, 2需关注, 3高危',
    purine_level VARCHAR(20) DEFAULT 'LOW' COMMENT '嘌呤等级: LOW, MEDIUM, HIGH',
    glycemic_index VARCHAR(20) DEFAULT 'LOW' COMMENT '升糖指数: LOW, MEDIUM, HIGH',
    common_allergen INT DEFAULT 0 COMMENT '是否常见过敏原: 1是, 0否',
    description VARCHAR(500) COMMENT '毒理生化特征与摄入指引',
    PRIMARY KEY (id),
    UNIQUE KEY uk_ingredient_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='食品成分与添加剂毒理特征库';

-- 5. 食品菜品档案表
CREATE TABLE IF NOT EXISTS food_dish (
    id BIGINT NOT NULL AUTO_INCREMENT COMMENT '主键ID',
    stall_id BIGINT NOT NULL COMMENT '所属商户档口ID',
    dish_name VARCHAR(100) NOT NULL COMMENT '食品/菜品名称',
    category VARCHAR(50) COMMENT '分类: 热炒, 凉拌菜, 汤煲, 面点主食, 饮品, 预制即食',
    price DECIMAL(10,2) COMMENT '单价',
    cooking_method VARCHAR(50) COMMENT '烹饪工艺: 爆炒, 慢炖, 凉拌, 油炸, 蒸煮, 烘烤',
    shelf_life_hours INT DEFAULT 4 COMMENT '建议存放时限(小时)',
    storage_temp VARCHAR(50) DEFAULT '常温' COMMENT '保存环境要求: 常温, 低温冷藏2-6℃, 恒温热藏>60℃',
    status INT DEFAULT 1 COMMENT '状态: 1在售, 0下架整顿',
    data_domain VARCHAR(16) NOT NULL DEFAULT 'CN' COMMENT '数据域: CN(中方餐饮), US(美方OFF原生)',
    create_time DATETIME DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
    PRIMARY KEY (id),
    KEY idx_dish_domain_status (data_domain, status, id),
    KEY idx_dish_stall_cat (stall_id, category),
    KEY idx_dish_status_time (status, create_time),
    KEY idx_dish_name (dish_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='食品菜品档案表';

-- 6. 食品配方成分关联表
CREATE TABLE IF NOT EXISTS dish_ingredient_relation (
    id BIGINT NOT NULL AUTO_INCREMENT COMMENT '主键ID',
    dish_id BIGINT NOT NULL COMMENT '食品菜品ID',
    ingredient_id BIGINT NOT NULL COMMENT '成分ID',
    proportion VARCHAR(50) COMMENT '配料占比说明',
    dosage_mg DECIMAL(10,2) DEFAULT 0.00 COMMENT '估算含量mg/g',
    is_raw INT DEFAULT 0 COMMENT '是否未经高温熟化的生鲜/冷拌: 1是, 0否',
    PRIMARY KEY (id),
    KEY idx_dish (dish_id),
    KEY idx_ingredient (ingredient_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='食品配方成分关联表';

-- 7. 成分交叉危险规则库 (核心生化毒理与配伍禁忌规则)
CREATE TABLE IF NOT EXISTS cross_hazard_rule (
    id BIGINT NOT NULL AUTO_INCREMENT COMMENT '主键ID',
    rule_name VARCHAR(150) NOT NULL COMMENT '规则标题',
    ingredient_a_id BIGINT NOT NULL COMMENT '成分A ID',
    ingredient_b_id BIGINT NOT NULL COMMENT '成分B ID',
    hazard_level VARCHAR(20) NOT NULL COMMENT '危险严重度: LOW, MEDIUM, HIGH, CRITICAL',
    toxicology_mechanism TEXT COMMENT '毒理生化交叉反应机理',
    symptoms VARCHAR(255) COMMENT '临床中毒与不良反应',
    preventive_measure VARCHAR(255) COMMENT '预防整改与安全控制对策',
    PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='成分交叉检测规则库';

-- 8. 食品安全隐患智能排查巡检日志
CREATE TABLE IF NOT EXISTS hazard_inspection_log (
    id BIGINT NOT NULL AUTO_INCREMENT COMMENT '主键ID',
    dish_id BIGINT NOT NULL COMMENT '食品ID',
    stall_id BIGINT NOT NULL COMMENT '商户档口ID',
    detected_rules TEXT COMMENT '命中的成分交叉规则(JSON格式)',
    composite_risk_score DECIMAL(5,2) COMMENT '综合危险度评分(0-100)',
    ml_predicted_level VARCHAR(20) COMMENT '机器学习预测等级: SAFE, LOW_RISK, MEDIUM_RISK, HIGH_HAZARD',
    ml_confidence DECIMAL(4,3) COMMENT '机器学习置信度',
    inspection_status VARCHAR(20) DEFAULT 'PENDING' COMMENT '状态: PENDING(待整改), SUBMITTED(商户已提交待复核), RECTIFIED(复核通过已整改), REJECTED(复核驳回需重改), DISMISSED(已复核安全)',
    rectification_remark VARCHAR(500) COMMENT '整改反馈说明',
    create_time DATETIME DEFAULT CURRENT_TIMESTAMP COMMENT '巡检记录时间',
    PRIMARY KEY (id),
    KEY idx_insp_stall_status (stall_id, inspection_status),
    KEY idx_insp_level_time (ml_predicted_level, create_time),
    KEY idx_insp_dish (dish_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='食品安全隐患智能排查巡检日志';

-- 9. 消费者饮食个性化食品安全预警记录表
CREATE TABLE IF NOT EXISTS personal_warning_log (
    id BIGINT NOT NULL AUTO_INCREMENT COMMENT '主键ID',
    user_id BIGINT NOT NULL COMMENT '消费者用户ID',
    dish_ids VARCHAR(255) NOT NULL COMMENT '选购食品ID集合(逗号分隔)',
    dish_names VARCHAR(500) NOT NULL COMMENT '食品名称组合',
    warning_level VARCHAR(20) NOT NULL COMMENT '预警级别: GREEN_SAFE, YELLOW_CARE, ORANGE_WARN, RED_DANGER',
    matched_allergens VARCHAR(255) COMMENT '命中就餐者过敏原',
    matched_cross_hazards TEXT COMMENT '命中的成分交叉隐患详情',
    health_advice TEXT COMMENT '个性化饮食营养防范建议',
    create_time DATETIME DEFAULT CURRENT_TIMESTAMP COMMENT '预警记录时间',
    PRIMARY KEY (id),
    KEY idx_warn_user_time (user_id, create_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='消费者饮食个性化食品安全预警表';

-- 10. 食品安全风险预警通告表
CREATE TABLE IF NOT EXISTS early_warning_bulletin (
    id BIGINT NOT NULL AUTO_INCREMENT COMMENT '主键ID',
    title VARCHAR(150) NOT NULL COMMENT '通告标题',
    level VARCHAR(20) NOT NULL COMMENT '预警等级: INFO, WARNING, URGENT',
    publisher VARCHAR(50) DEFAULT '食品安全质量监管部' COMMENT '发布主体',
    content TEXT NOT NULL COMMENT '通报详细内容',
    target_stall_id BIGINT COMMENT '涉及商户/档口ID(若为全局通报则为null)',
    status INT DEFAULT 1 COMMENT '状态: 1生效, 0撤销',
    create_time DATETIME DEFAULT CURRENT_TIMESTAMP COMMENT '发布时间',
    PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='食品安全风险预警通告表';

-- 11. AI 智能风控策略实时热配置表
CREATE TABLE IF NOT EXISTS sys_ai_policy_config (
    id BIGINT NOT NULL COMMENT '固定主键ID=1(全局生效策略)',
    policy_mode VARCHAR(32) NOT NULL DEFAULT 'BALANCED' COMMENT '策略模式: CAMPUS_STRICT, BALANCED, RELAXED_PILOT, CUSTOM',
    auto_bulletin_threshold DECIMAL(5,2) NOT NULL DEFAULT 80.00 COMMENT '自动签发URGENT紧急通告的风险分数线(50-98)',
    pending_order_threshold DECIMAL(5,2) NOT NULL DEFAULT 55.00 COMMENT '巡检自动建档为PENDING待整改工单的风险分数线(30-90)',
    review_confidence_floor DECIMAL(4,3) NOT NULL DEFAULT 0.780 COMMENT '低于该置信度自动标记需人工重点复核(0.50-0.95)',
    auto_bulletin_enabled TINYINT(1) NOT NULL DEFAULT 1 COMMENT '是否开启高危自动异步发布紧急预警通告(1开启, 0关闭)',
    force_rule_fallback TINYINT(1) NOT NULL DEFAULT 0 COMMENT '是否强制切换本地毒理规则引擎(0为AI优先自动降级, 1为强制规则容灾演练)',
    default_scan_temp DECIMAL(4,1) NOT NULL DEFAULT 32.0 COMMENT '批量情景排雷默认模拟温度(℃)',
    default_scan_hours DECIMAL(4,1) NOT NULL DEFAULT 4.0 COMMENT '批量情景排雷默认存放时长(小时)',
    updated_by VARCHAR(64) DEFAULT 'admin' COMMENT '最近修改管理员账号',
    update_time DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '最近更新时间',
    PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='AI智能风控策略实时热配置表';

-- 12. AI 巡检结果人工复核与纠偏审计表
CREATE TABLE IF NOT EXISTS ai_review_feedback (
    id BIGINT NOT NULL AUTO_INCREMENT COMMENT '主键ID',
    inspection_id BIGINT NOT NULL COMMENT '关联巡检工单ID(hazard_inspection_log.id)',
    dish_id BIGINT DEFAULT NULL COMMENT '关联菜品ID',
    stall_id BIGINT DEFAULT NULL COMMENT '关联档口ID',
    ai_predicted_level VARCHAR(20) NOT NULL COMMENT 'AI原始预测等级',
    ai_risk_score DECIMAL(5,2) DEFAULT NULL COMMENT 'AI原始风险评分',
    human_verdict VARCHAR(20) NOT NULL COMMENT '人工复核结论: ACCURATE, FALSE_POSITIVE, FALSE_NEGATIVE',
    corrected_level VARCHAR(20) NOT NULL COMMENT '人工确认的实际风险等级',
    review_note VARCHAR(500) DEFAULT NULL COMMENT '人工复核与纠偏依据说明',
    reviewer_id BIGINT DEFAULT NULL COMMENT '复核人用户ID',
    reviewer_name VARCHAR(64) DEFAULT '系统监管员' COMMENT '复核人姓名或账号',
    create_time DATETIME DEFAULT CURRENT_TIMESTAMP COMMENT '复核时间',
    PRIMARY KEY (id),
    UNIQUE KEY uk_review_inspection (inspection_id),
    KEY idx_review_verdict_time (human_verdict, create_time),
    KEY idx_review_stall (stall_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='AI巡检结果人工复核与纠偏审计表';

-- ====================================================================
-- 初始化初始演示数据 (INSERT IGNORE 可重复安全执行)
-- ====================================================================

-- 插入用户数据 (演示密码均为 123456，采用 Spring Security BCrypt 强哈希存储)
INSERT IGNORE INTO sys_user (id, username, password, real_name, role, email, phone, department, stall_id)
VALUES
(1, 'admin', '$2a$10$IhqcjprJvyDUT2Qswc/r8.kdzr.X1HR8SsmVqk7EVEyTLFIQAXARW', '系统管理员(食品质量监管部)', 'ADMIN', 'admin@foodsec.com', '13900000001', '食品安全与营养监管处', NULL),
(2, 'student_zhang', '$2a$10$IhqcjprJvyDUT2Qswc/r8.kdzr.X1HR8SsmVqk7EVEyTLFIQAXARW', '张先生(海鲜/花生过敏体质)', 'STUDENT', 'zhang@consumer.com', '13900000002', '信息技术部', NULL),
(3, 'teacher_li', '$2a$10$IhqcjprJvyDUT2Qswc/r8.kdzr.X1HR8SsmVqk7EVEyTLFIQAXARW', '李女士(痛风/高尿酸人群)', 'TEACHER', 'li@consumer.com', '13900000003', '教育培训部', NULL),
(4, 'stall_wang', '$2a$10$IhqcjprJvyDUT2Qswc/r8.kdzr.X1HR8SsmVqk7EVEyTLFIQAXARW', '王师傅(第一美食品鉴档口店长)', 'STALL_STAFF', 'wang@catering.com', '13900000004', '餐饮服务中心', 1);

-- 插入消费者个性化健康档案
INSERT IGNORE INTO user_health_profile (id, user_id, allergens, chronic_conditions, metabolic_traits, dietary_preference, emergency_contact, emergency_phone)
VALUES
(1, 2, '海鲜,花生,大豆', '无', '乳糖不耐受', '清淡少油,避开生鲜坚果', '张父', '13811112222'),
(2, 3, '无', '高尿酸/痛风,轻度高血压', '无', '低嘌呤,低盐,禁浓肉汤海鲜', '李配偶', '13833334444');

-- 插入餐饮商户与档口数据
INSERT IGNORE INTO canteen_stall (id, canteen_name, stall_name, manager_name, contact_phone, hygiene_score, safety_grade, status)
VALUES
(1, '第一餐饮美食品鉴区', '川湘家常热炒档', '王师傅', '13900000004', 96.50, 'A', 1),
(2, '特色海鲜风味街', '潮汕海鲜砂锅粥档', '陈师傅', '13900000005', 88.00, 'B', 1),
(3, '健康营养轻食中心', '轻食沙拉与风味工坊', '刘师傅', '13900000006', 94.00, 'A', 1),
(4, '风味清真特色坊', '特色清真风味面食', '马师傅', '13900000007', 98.00, 'A', 1);

-- 插入标准成分与添加剂特征库
INSERT IGNORE INTO food_ingredient (id, name, category, hazard_level, purine_level, glycemic_index, common_allergen, description)
VALUES
(1, '菠菜', '原料蔬菜', 0, 'LOW', 'LOW', 0, '富含大量草酸，与高钙食材直接混合易形成草酸钙沉积，需充分焯水'),
(2, '豆腐', '豆制品', 0, 'MEDIUM', 'LOW', 1, '富含优质植物蛋白与钙质，草酸结合前体；过敏体质需留意大豆蛋白'),
(3, '海虾', '水产海鲜', 1, 'HIGH', 'LOW', 1, '富含仲胺及高嘌呤成分，强常见水产致敏原，与亚硝酸盐反应可生成亚硝胺致癌物'),
(4, '亚硝酸钠', '食品添加剂', 3, 'LOW', 'LOW', 0, '常见肉类发色防腐剂，摄入超标具有急性毒性，与仲胺反应生成强致癌物亚硝基化合物'),
(5, '四季豆(扁豆)', '原料蔬菜', 2, 'LOW', 'LOW', 0, '含有植物血凝素(PHA)和皂苷，未彻底焖熟煮透极易引发群体性急性恶心呕吐中毒'),
(6, '花生碎', '坚果谷物', 1, 'LOW', 'LOW', 1, '烈性过敏原，微量摄入可诱发部分过敏体质急性喉头水肿甚至过敏性休克'),
(7, '鲜牛奶', '乳制品', 0, 'LOW', 'LOW', 1, '含乳糖及酪蛋白，乳糖酶缺乏症消费者饮用后可引发急性腹胀腹泻'),
(8, '日落黄(色素)', '食品添加剂', 1, 'LOW', 'LOW', 0, '人工合成偶氮类食用色素，叠加过多可能加重代谢负担'),
(9, '动物内脏(猪肝)', '肉禽蛋类', 1, 'HIGH', 'LOW', 0, '极高嘌呤食材(>300mg/100g)，痛风及高尿酸血症人群严禁频繁食用'),
(10, '精制高果糖浆', '食品添加剂', 1, 'LOW', 'HIGH', 0, '超高升糖负荷添加剂，高血糖人群需严格控制摄入'),
(11, '三文鱼刺身', '水产海鲜', 2, 'HIGH', 'LOW', 1, '生鲜冷食，若常温放置超过2小时细菌菌落总数呈指数增长，存在寄生虫与交叉污染隐患'),
(12, '西红柿', '原料蔬菜', 0, 'LOW', 'LOW', 0, '富含番茄红素与维生素C，生熟食均安全无冲突');

-- 插入食品菜品
INSERT IGNORE INTO food_dish (id, stall_id, dish_name, category, price, cooking_method, shelf_life_hours, storage_temp, status)
VALUES
(1, 1, '番茄炒鸡蛋', '热炒', 8.00, '爆炒', 4, '保温>60℃', 1),
(2, 1, '菠菜烧豆干', '热炒', 7.50, '爆炒', 4, '常温', 1),
(3, 2, '海鲜基围虾砂锅粥', '汤煲', 18.00, '慢炖', 3, '保温>60℃', 1),
(4, 1, '干煸四季豆肉沫', '热炒', 12.00, '爆炒', 4, '保温>60℃', 1),
(5, 3, '泰式生鲜三文鱼轻食沙拉', '凉拌菜', 22.00, '凉拌', 2, '低温冷藏2-6℃', 1),
(6, 1, '老卤爆炒猪肝', '热炒', 15.00, '爆炒', 4, '保温>60℃', 1),
(7, 3, '香浓花生碎鲜奶茶', '饮品', 10.00, '现调', 2, '冷藏2-6℃', 1);

-- 插入菜品与配方成分关联
INSERT IGNORE INTO dish_ingredient_relation (id, dish_id, ingredient_id, proportion, dosage_mg, is_raw)
VALUES
(1, 1, 12, '主料(60%)', 200.0, 0), -- 番茄炒鸡蛋: 番茄
(2, 2, 1, '主料(50%)', 150.0, 0),  -- 菠菜烧豆干: 菠菜
(3, 2, 2, '配料(40%)', 120.0, 0),  -- 菠菜烧豆干: 豆腐/豆干
(4, 3, 3, '主料(40%)', 100.0, 0),  -- 海鲜粥: 海虾
(5, 4, 5, '主料(70%)', 250.0, 0),  -- 干煸四季豆: 四季豆
(6, 4, 4, '添加微量', 5.0, 0),    -- 干煸四季豆腌肉: 亚硝酸钠
(7, 5, 11, '主料(50%)', 120.0, 1), -- 三文鱼沙拉: 三文鱼刺身(生食)
(8, 6, 9, '主料(80%)', 200.0, 0),  -- 爆炒猪肝: 动物内脏
(9, 7, 6, '辅料撒料', 20.0, 0),   -- 奶茶: 花生碎
(10, 7, 7, '主料(80%)', 250.0, 0), -- 奶茶: 鲜牛奶
(11, 7, 10, '甜味调配', 30.0, 0);  -- 奶茶: 果糖浆

-- 插入成分交叉危险规则库 (食品生化与毒理学真实规则)
INSERT IGNORE INTO cross_hazard_rule (id, rule_name, ingredient_a_id, ingredient_b_id, hazard_level, toxicology_mechanism, symptoms, preventive_measure)
VALUES
(1, '高草酸与高钙食材直接混炒结石沉淀阻碍吸收', 1, 2, 'MEDIUM',
 '菠菜中富含的高浓度草酸与豆干中游离钙离子在消化道结合生成难溶性草酸钙沉淀，降低钙吸收率并增加泌尿系结石发病率。',
 '胃肠腹胀不适、钙质吸收障碍、长期大量可能促发泌尿系统草酸钙微结晶',
 '烹调前务必将菠菜沸水焯烫30秒以上以去除80%以上草酸，或分锅间隔出餐。'),

(2, '富含仲胺海鲜原料与亚硝酸盐反应生成强致癌物亚硝胺', 3, 4, 'HIGH',
 '海虾等水产中富含二甲胺等仲胺类前体物质，在酸性消化液及加热条件下极易与亚硝酸盐发生亚硝化反应生成强致癌化合物N-亚硝基二甲胺(NDMA)。',
 '消化道刺激、长期累积具有强肝毒性及显著致癌风险',
 '严禁将加工肉制品腌制防腐料(亚硝酸盐)与海鲜同锅混炒或同槽贮存。'),

(3, '生鲜水产冷食温控超时微生物与腐败胺交叉激增', 11, 3, 'HIGH',
 '生鲜海产品未受高温灭菌，在常温(>15℃)环境下组胺生成菌迅速繁殖，蛋白质降解生成生物胺(组胺/尸胺)，产生变质毒性。',
 '面部潮红、心悸头痛、急性组胺中毒伴严重恶心腹泻',
 '必须严格低温冷藏(2-6℃)并在2小时内食用完毕，严禁室温裸露摆台。'),

(4, '四季豆未熟化皂苷与防腐剂交叉代谢肝肾负担', 5, 4, 'CRITICAL',
 '四季豆未烧熟煮透时所含凝集素使红细胞凝集，皂苷强烈刺激消化道，若再叠加防腐剂残留，毒素吸收速率加快。',
 '剧烈恶心、呕吐、阵发性腹痛、水样便，重者脱水休克',
 '干煸或小炒四季豆必须确保翻炒焖煮至少15分钟以上，彻底消除生味。');

-- 插入初始食品安全通报
INSERT IGNORE INTO early_warning_bulletin (id, title, level, publisher, content, target_stall_id, status)
VALUES
(1, '【风险警示】豆类食材彻底熟化加工及防范生化毒素中毒通告', 'WARNING', '食品安全质量监管部',
 '近期天气变化，各餐饮单位与档口在加工四季豆、扁豆、油豆角时，必须执行“焯水+充分焖煮15分钟”规范，彻底灭活植物血凝素和皂苷，严禁凉拌生拌！', 1, 1);

-- 插入初始食品安全管理岗位
INSERT IGNORE INTO job_position (id, title, department, description, requirements, salary_range, location)
VALUES
(1, '食品安全质量巡检专员', '食品安全质量监管部', '负责食堂档口日常卫生抽检、冷链温控核查与整改闭环复检。', '食品科学与工程或公共卫生相关背景，熟悉 HACCP 与校园餐饮规范。', '6k-9k', '第一学生食堂 / 监管中心'),
(2, '配料毒理与致敏原审核员', '营养与配料审核组', '审核新增菜品配方投料比例、添加剂合规性及过敏原标签标注。', '具备食品添加剂使用标准 GB 2760 审核经验，严谨细致。', '7k-10k', '健康营养轻食中心');

-- 插入默认 AI 风控策略配置
INSERT IGNORE INTO sys_ai_policy_config (
    id, policy_mode, auto_bulletin_threshold, pending_order_threshold,
    review_confidence_floor, auto_bulletin_enabled, force_rule_fallback,
    default_scan_temp, default_scan_hours, updated_by
) VALUES (
    1, 'BALANCED', 80.00, 55.00, 0.780, 1, 0, 32.0, 4.0, 'admin'
);
