-- =============================================================================
-- FoodSurveillance 实际场景双补强升级脚本 (可复现 ETL 生成)
--   补强一：NMPA 64 条药食冲突联动个人健康档案 (current_medications) + 临床分类
--   补强二：高危食材、天然毒素、食源性致病菌与 GB 7718 强制致敏原防控库 (26 条)
-- =============================================================================
USE food_surveillance_db;
SET NAMES utf8mb4;

-- 1. 幂等升级 user_health_profile / personal_warning_log / drug_food_conflict
DROP PROCEDURE IF EXISTS sp_upgrade_practical_enhancements;
DELIMITER $$
CREATE PROCEDURE sp_upgrade_practical_enhancements()
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user_health_profile' AND COLUMN_NAME = 'current_medications'
    ) THEN
        ALTER TABLE user_health_profile ADD COLUMN current_medications VARCHAR(500) DEFAULT NULL COMMENT '当前常用药物(逗号分隔，关联NMPA药食冲突库)' AFTER metabolic_traits;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'personal_warning_log' AND COLUMN_NAME = 'matched_drug_conflicts'
    ) THEN
        ALTER TABLE personal_warning_log ADD COLUMN matched_drug_conflicts TEXT DEFAULT NULL COMMENT '命中的NMPA药食冲突明细(JSON)' AFTER matched_cross_hazards;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'drug_food_conflict' AND COLUMN_NAME = 'drug_category'
    ) THEN
        ALTER TABLE drug_food_conflict ADD COLUMN drug_category VARCHAR(64) NOT NULL DEFAULT '临床常用药' COMMENT '药品临床系统分类(来自common_drugs.json)' AFTER drug_name;
    END IF;
END$$
DELIMITER ;
CALL sp_upgrade_practical_enhancements();
DROP PROCEDURE IF EXISTS sp_upgrade_practical_enhancements;

-- 2. 用 common_drugs.json 精准回填 drug_food_conflict.drug_category
UPDATE drug_food_conflict SET drug_category = '甲状腺' WHERE drug_name = '丙硫氧嘧啶';
UPDATE drug_food_conflict SET drug_category = '糖尿病用药' WHERE drug_name = '二甲双胍';
UPDATE drug_food_conflict SET drug_category = '神经系统' WHERE drug_name = '佐匹克隆';
UPDATE drug_food_conflict SET drug_category = '痛风/高尿酸' WHERE drug_name = '别嘌醇';
UPDATE drug_food_conflict SET drug_category = '心血管系统' WHERE drug_name = '华法林';
UPDATE drug_food_conflict SET drug_category = '心血管系统' WHERE drug_name = '卡托普利';
UPDATE drug_food_conflict SET drug_category = '骨骼/风湿' WHERE drug_name = '双氯芬酸';
UPDATE drug_food_conflict SET drug_category = '心血管系统' WHERE drug_name = '呋塞米';
UPDATE drug_food_conflict SET drug_category = '神经系统' WHERE drug_name = '唑吡坦';
UPDATE drug_food_conflict SET drug_category = '骨骼/风湿' WHERE drug_name = '塞来昔布';
UPDATE drug_food_conflict SET drug_category = '神经系统' WHERE drug_name = '多奈哌齐';
UPDATE drug_food_conflict SET drug_category = '抗感染' WHERE drug_name = '头孢克洛';
UPDATE drug_food_conflict SET drug_category = '抗感染' WHERE drug_name = '头孢克肟';
UPDATE drug_food_conflict SET drug_category = '抗感染' WHERE drug_name = '头孢哌酮';
UPDATE drug_food_conflict SET drug_category = '抗感染' WHERE drug_name = '头孢唑肟';
UPDATE drug_food_conflict SET drug_category = '抗感染' WHERE drug_name = '头孢孟多';
UPDATE drug_food_conflict SET drug_category = '抗感染' WHERE drug_name = '头孢替坦';
UPDATE drug_food_conflict SET drug_category = '抗感染' WHERE drug_name = '头孢甲肟';
UPDATE drug_food_conflict SET drug_category = '抗感染' WHERE drug_name = '头孢美唑';
UPDATE drug_food_conflict SET drug_category = '消化系统' WHERE drug_name = '奥美拉唑';
UPDATE drug_food_conflict SET drug_category = '抗感染' WHERE drug_name = '左氧氟沙星';
UPDATE drug_food_conflict SET drug_category = '甲状腺' WHERE drug_name = '左甲状腺素';
UPDATE drug_food_conflict SET drug_category = '呼吸系统' WHERE drug_name = '布地奈德';
UPDATE drug_food_conflict SET drug_category = '骨骼/风湿' WHERE drug_name = '布洛芬';
UPDATE drug_food_conflict SET drug_category = '抗感染' WHERE drug_name = '拉氧头孢';
UPDATE drug_food_conflict SET drug_category = '抗感染' WHERE drug_name = '替硝唑';
UPDATE drug_food_conflict SET drug_category = '骨骼/风湿' WHERE drug_name = '来氟米特';
UPDATE drug_food_conflict SET drug_category = '心血管系统' WHERE drug_name = '氢氯噻嗪';
UPDATE drug_food_conflict SET drug_category = '心血管系统' WHERE drug_name = '氨氯地平';
UPDATE drug_food_conflict SET drug_category = '呼吸系统' WHERE drug_name = '氨茶碱';
UPDATE drug_food_conflict SET drug_category = '心血管系统' WHERE drug_name = '氯吡格雷';
UPDATE drug_food_conflict SET drug_category = '糖尿病用药' WHERE drug_name = '瑞格列奈';
UPDATE drug_food_conflict SET drug_category = '调脂药' WHERE drug_name = '瑞舒伐他汀';
UPDATE drug_food_conflict SET drug_category = '甲状腺' WHERE drug_name = '甲巯咪唑';
UPDATE drug_food_conflict SET drug_category = '骨骼/风湿' WHERE drug_name = '甲氨蝶呤';
UPDATE drug_food_conflict SET drug_category = '抗感染' WHERE drug_name = '甲硝唑';
UPDATE drug_food_conflict SET drug_category = '心血管系统' WHERE drug_name = '硝苯地平';
UPDATE drug_food_conflict SET drug_category = '消化系统' WHERE drug_name = '硫糖铝';
UPDATE drug_food_conflict SET drug_category = '骨骼/风湿' WHERE drug_name = '碳酸钙 D3';
UPDATE drug_food_conflict SET drug_category = '痛风/高尿酸' WHERE drug_name = '秋水仙碱';
UPDATE drug_food_conflict SET drug_category = '心血管系统' WHERE drug_name = '缬沙坦';
UPDATE drug_food_conflict SET drug_category = '心血管系统' WHERE drug_name = '美托洛尔';
UPDATE drug_food_conflict SET drug_category = '糖尿病用药' WHERE drug_name = '胰岛素';
UPDATE drug_food_conflict SET drug_category = '神经系统' WHERE drug_name = '艾司唑仑';
UPDATE drug_food_conflict SET drug_category = '痛风/高尿酸' WHERE drug_name = '苯溴马隆';
UPDATE drug_food_conflict SET drug_category = '抗感染' WHERE drug_name = '莫西沙星';
UPDATE drug_food_conflict SET drug_category = '心血管系统' WHERE drug_name = '螺内酯';
UPDATE drug_food_conflict SET drug_category = '糖尿病用药' WHERE drug_name = '西格列汀';
UPDATE drug_food_conflict SET drug_category = '骨骼/风湿' WHERE drug_name = '阿仑膦酸钠';
UPDATE drug_food_conflict SET drug_category = '糖尿病用药' WHERE drug_name = '阿卡波糖';
UPDATE drug_food_conflict SET drug_category = '心血管系统' WHERE drug_name = '阿司匹林';
UPDATE drug_food_conflict SET drug_category = '抗感染' WHERE drug_name = '阿奇霉素';
UPDATE drug_food_conflict SET drug_category = '调脂药' WHERE drug_name = '阿托伐他汀';
UPDATE drug_food_conflict SET drug_category = '抗感染' WHERE drug_name = '阿莫西林';
UPDATE drug_food_conflict SET drug_category = '消化系统' WHERE drug_name = '雷尼替丁';
UPDATE drug_food_conflict SET drug_category = '痛风/高尿酸' WHERE drug_name = '非布司他';
UPDATE drug_food_conflict SET drug_category = '调脂药' WHERE drug_name = '非诺贝特';

-- 3. 创建高危食材、天然毒素、食源性致病菌与 GB 7718 强制致敏原防控库 (26 条)
CREATE TABLE IF NOT EXISTS food_hazard_control_guide (
    id BIGINT AUTO_INCREMENT PRIMARY KEY COMMENT '主键ID',
    hazard_code VARCHAR(32) NOT NULL COMMENT '风险指南编码',
    title VARCHAR(160) NOT NULL COMMENT '风险防控标题',
    hazard_category VARCHAR(48) NOT NULL COMMENT '分类: 天然毒素/食源性致病菌/生物胺与腐败/GB 7718 强制致敏原',
    risk_agent VARCHAR(140) NOT NULL COMMENT '致病因子/毒素/致敏物质',
    trigger_keywords VARCHAR(450) NOT NULL COMMENT '关联触发食材与菜品关键词(顿号分隔)',
    severity VARCHAR(20) NOT NULL DEFAULT 'HIGH' COMMENT '严重等级: CRITICAL/HIGH/MEDIUM',
    trigger_condition VARCHAR(350) NOT NULL COMMENT '高发诱因与危险工况',
    clinical_symptoms VARCHAR(350) NOT NULL COMMENT '典型临床症状与危害',
    ccp_control_measure TEXT NOT NULL COMMENT '后厨关键控制点(CCP)与消费防控红线',
    hidden_carriers VARCHAR(350) DEFAULT '' COMMENT '常见高发菜品或隐形载体食物',
    source_standard VARCHAR(255) NOT NULL COMMENT '权威法规标准与官方手册出处',
    UNIQUE KEY uk_fhc_code (hazard_code),
    INDEX idx_fhc_cat_sev (hazard_category, severity)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='高危食材天然毒素、食源性致病菌及GB7718致敏原防控指南库';

TRUNCATE TABLE food_hazard_control_guide;
INSERT INTO food_hazard_control_guide (hazard_code, title, hazard_category, risk_agent, trigger_keywords, severity, trigger_condition, clinical_symptoms, ccp_control_measure, hidden_carriers, source_standard) VALUES
('FHC_A01', 'GB 7718 强制致敏原：含麸质谷物及其制品', 'GB 7718 强制致敏原', '含麸质谷物及其制品', '小麦、大麦、燕麦、黑麦、荞麦、莜麦、薏米、面粉、麦麸、麦芽', 'HIGH', '菜品配料或隐形辅料含有含麸质谷物及其制品，或共用锅具/砧板/油锅造成微量交叉接触', '敏感人群可出现荨麻疹、口唇肿胀、腹痛腹泻，严重者诱发急性喉头水肿与过敏性休克', '预包装与食堂窗口须明确公示致敏原标识；过敏体质就餐前重点核查隐形载体（面包、蛋糕、饼干、面条、馒头、饺子皮），后厨严格区分专用工器具避免交叉接触。', '面包、蛋糕、饼干、面条、馒头、饺子皮、披萨、麦片、啤酒', 'GB 7718-2025 预包装食品标签通则（八大类强制标注致敏原）'),
('FHC_A02', 'GB 7718 强制致敏原：甲壳类动物及其制品', 'GB 7718 强制致敏原', '甲壳类动物及其制品', '虾、蟹、龙虾、小龙虾、皮皮虾、虾仁、蟹棒、虾酱', 'HIGH', '菜品配料或隐形辅料含有甲壳类动物及其制品，或共用锅具/砧板/油锅造成微量交叉接触', '敏感人群可出现荨麻疹、口唇肿胀、腹痛腹泻，严重者诱发急性喉头水肿与过敏性休克', '预包装与食堂窗口须明确公示致敏原标识；过敏体质就餐前重点核查隐形载体（虾饺、蟹黄、海鲜酱油、XO酱），后厨严格区分专用工器具避免交叉接触。', '虾饺、蟹黄、海鲜酱油、XO酱', 'GB 7718-2025 预包装食品标签通则（八大类强制标注致敏原）'),
('FHC_A03', 'GB 7718 强制致敏原：鱼类及其制品', 'GB 7718 强制致敏原', '鱼类及其制品', '鲈鱼、鳕鱼、三文鱼、金枪鱼、带鱼、鲫鱼、草鱼、鲤鱼、鱼翅、鱼丸、鱼豆腐、鱼籽', 'HIGH', '菜品配料或隐形辅料含有鱼类及其制品，或共用锅具/砧板/油锅造成微量交叉接触', '敏感人群可出现荨麻疹、口唇肿胀、腹痛腹泻，严重者诱发急性喉头水肿与过敏性休克', '预包装与食堂窗口须明确公示致敏原标识；过敏体质就餐前重点核查隐形载体（鱼露、鱼香肉丝、海鲜酱油、日料刺身），后厨严格区分专用工器具避免交叉接触。', '鱼露、鱼香肉丝、海鲜酱油、日料刺身', 'GB 7718-2025 预包装食品标签通则（八大类强制标注致敏原）'),
('FHC_A04', 'GB 7718 强制致敏原：蛋类及其制品', 'GB 7718 强制致敏原', '蛋类及其制品', '鸡蛋、鸭蛋、鹅蛋、鹌鹑蛋、蛋清、蛋黄、蛋白粉、蛋液', 'HIGH', '菜品配料或隐形辅料含有蛋类及其制品，或共用锅具/砧板/油锅造成微量交叉接触', '敏感人群可出现荨麻疹、口唇肿胀、腹痛腹泻，严重者诱发急性喉头水肿与过敏性休克', '预包装与食堂窗口须明确公示致敏原标识；过敏体质就餐前重点核查隐形载体（蛋糕、蛋黄派、沙拉酱、蛋挞、蛋炒饭、蛋花汤），后厨严格区分专用工器具避免交叉接触。', '蛋糕、蛋黄派、沙拉酱、蛋挞、蛋炒饭、蛋花汤、提拉米苏、蛋黄酱', 'GB 7718-2025 预包装食品标签通则（八大类强制标注致敏原）'),
('FHC_A05', 'GB 7718 强制致敏原：花生及其制品', 'GB 7718 强制致敏原', '花生及其制品', '花生、花生仁、花生酱、花生米、花生碎、花生油', 'HIGH', '菜品配料或隐形辅料含有花生及其制品，或共用锅具/砧板/油锅造成微量交叉接触', '敏感人群可出现荨麻疹、口唇肿胀、腹痛腹泻，严重者诱发急性喉头水肿与过敏性休克', '预包装与食堂窗口须明确公示致敏原标识；过敏体质就餐前重点核查隐形载体（八宝粥、花生糖、花生酥、宫保鸡丁、老醋花生、麻婆豆腐），后厨严格区分专用工器具避免交叉接触。', '八宝粥、花生糖、花生酥、宫保鸡丁、老醋花生、麻婆豆腐', 'GB 7718-2025 预包装食品标签通则（八大类强制标注致敏原）'),
('FHC_A06', 'GB 7718 强制致敏原：大豆及其制品', 'GB 7718 强制致敏原', '大豆及其制品', '大豆、黄豆、黑豆、青豆、豆腐、豆浆、豆皮、腐竹、豆瓣酱、酱油、黄豆酱、豆豉、纳豆、豆腐脑', 'HIGH', '菜品配料或隐形辅料含有大豆及其制品，或共用锅具/砧板/油锅造成微量交叉接触', '敏感人群可出现荨麻疹、口唇肿胀、腹痛腹泻，严重者诱发急性喉头水肿与过敏性休克', '预包装与食堂窗口须明确公示致敏原标识；过敏体质就餐前重点核查隐形载体（豆腐干、豆渣、素鸡、油豆腐、豆浆粉、毛豆），后厨严格区分专用工器具避免交叉接触。', '豆腐干、豆渣、素鸡、油豆腐、豆浆粉、毛豆', 'GB 7718-2025 预包装食品标签通则（八大类强制标注致敏原）'),
('FHC_A07', 'GB 7718 强制致敏原：乳及乳制品', 'GB 7718 强制致敏原', '乳及乳制品', '牛奶、奶粉、羊奶、奶酪、黄油、奶油、乳清粉、奶片、奶酪粉、乳糖、酪蛋白', 'HIGH', '菜品配料或隐形辅料含有乳及乳制品，或共用锅具/砧板/油锅造成微量交叉接触', '敏感人群可出现荨麻疹、口唇肿胀、腹痛腹泻，严重者诱发急性喉头水肿与过敏性休克', '预包装与食堂窗口须明确公示致敏原标识；过敏体质就餐前重点核查隐形载体（酸奶、奶茶、奶咖、奶糖、奶昔、芝士），后厨严格区分专用工器具避免交叉接触。', '酸奶、奶茶、奶咖、奶糖、奶昔、芝士、乳饮料、冰淇淋、蛋糕、巧克力、烘焙食品、沙拉酱', 'GB 7718-2025 预包装食品标签通则（八大类强制标注致敏原）'),
('FHC_A08', 'GB 7718 强制致敏原：坚果与籽类', 'GB 7718 强制致敏原', '坚果与籽类', '杏仁、核桃、腰果、榛子、松子、开心果、夏威夷果、板栗、芝麻、葵花籽、南瓜子、西瓜子、亚麻籽、奇亚籽', 'HIGH', '菜品配料或隐形辅料含有坚果与籽类，或共用锅具/砧板/油锅造成微量交叉接触', '敏感人群可出现荨麻疹、口唇肿胀、腹痛腹泻，严重者诱发急性喉头水肿与过敏性休克', '预包装与食堂窗口须明确公示致敏原标识；过敏体质就餐前重点核查隐形载体（芝麻酱、芝麻糊、坚果油、八宝粥、桃酥、麻薯），后厨严格区分专用工器具避免交叉接触。', '芝麻酱、芝麻糊、坚果油、八宝粥、桃酥、麻薯、拌面酱', 'GB 7718-2025 预包装食品标签通则（八大类强制标注致敏原）'),
('FHC_001', '四季豆/扁豆未彻底熟透引发植物血凝素与皂苷中毒', '天然毒素', '植物血凝素 (PHA) / 皂苷', '四季豆、扁豆、芸豆、油豆角、四季豆(扁豆)', 'CRITICAL', '生食、凉拌、急火快炒或大锅受热不均导致中心未彻底煮熟（低温慢炖反而可能增强凝集素活性）', '进食后 1~3 小时突发剧烈恶心、呕吐、阵发性腹痛、水样腹泻，重者伴头晕脱水', '【后厨 CCP 红线】先沸水焯烫至豆色由鲜绿转为暗绿、无豆腥味，再充分翻炒焖煮至少 15 分钟确保中心 100℃ 彻底熟透；集体食堂严禁供应凉拌四季豆。', '干煸四季豆、清炒豆角、焖面配菜、大锅炖扁豆', 'FDA Bad Bug Book (2nd Ed., Phytohaemagglutinin) · CFSA 国家食安风险评估中心'),
('FHC_002', '久泡黑木耳/银耳及变质湿米粉产生剧毒米酵菌酸', '天然毒素', '米酵菌酸 (Bongkrekic acid · 椰毒假单胞菌)', '黑木耳、木耳、银耳、湿米粉、河粉、凉皮', 'CRITICAL', '干木耳/银耳在室温（>20℃）浸泡超过 4~8 小时或隔夜泡发；散装湿米粉常温久放发黏有异味', '潜伏期 0.5~12 小时，引发急性肝肾脑实质器官衰竭与休克，耐高温烹煮无法破坏，病死率极高', '【后厨 CCP 红线】干木耳随吃随泡，冷水泡发不超过 2~4 小时（或 4℃ 冷藏泡发），坚决杜绝隔夜泡发；湿米粉须 0~4℃ 冷藏并在当天用完，发黏变味立即整批废弃。', '凉拌木耳、木须肉、炒河粉、酸辣湿米粉、银耳羹', 'CFSA 国家食品安全风险评估中心米酵菌酸风险提示 · GB 31654-2021'),
('FHC_003', '发芽、表皮变绿土豆龙葵素急性中毒风险', '天然毒素', '龙葵素 / 茄碱 (Solanine)', '土豆、马铃薯、洋芋', 'HIGH', '马铃薯受光照表皮发绿、发芽或腐烂部位龙葵素含量激增数十倍，常规清炒难以彻底去除', '咽喉灼烧瘙痒、上腹剧痛、恶心呕吐、腹泻，重者出现瞳孔散大、抽搐及呼吸困难', '【后厨 CCP 红线】库房避光低温干燥储存土豆；验收严拒大面积发绿、发芽、软烂原料；轻微芽眼须深挖彻底削皮，烹饪可适量加醋辅助降解并充分煮熟。', '酸辣土豆丝、红烧土豆牛腩、土豆泥、咖喱鸡饭', 'FDA Bad Bug Book (Glycoalkaloids) · CFSA 国家食安风险评估中心'),
('FHC_004', '青皮红肉海鱼温控失当产生耐热组胺（假性过敏）', '生物胺与腐败', '组胺 (Histamine / Scombrotoxin)', '海鱼、带鱼、黄鱼、鲭鱼、金枪鱼、秋刀鱼、沙丁鱼、三文鱼', 'HIGH', '富含游离组氨酸的海鱼在 >4℃ 环境下存放，脱羧酶细菌迅速将组氨酸转化为组胺；组胺高度耐热，烹煮冷冻均无法破坏', '进食后数分钟至 2 小时出现面部潮红、口舌辛辣麻感、心悸头痛、皮疹荨麻疹与腹泻', '【后厨 CCP 红线】海鱼验收查验中心温度 ≤4℃，全程冷链储存；加工前彻底清除内脏和鱼鳃并尽快烹饪，严禁常温解冻或裸露摆台（参考 FDA 200 ppm 行动线）。', '香煎带鱼、红烧黄鱼、金枪鱼沙拉、日料海鱼刺身', 'FDA Bad Bug Book (2nd Ed., Scombrotoxin) · CFSA 组胺风险提示'),
('FHC_005', '生鲜海产刺身及甲壳类副溶血性弧菌快速增殖', '食源性致病菌', '副溶血性弧菌 (Vibrio parahaemolyticus)', '三文鱼刺身、生鱼片、刺身、海虾、基围虾、蟹、贝类、生鲜', 'CRITICAL', '生食水产未经过高温灭菌，在 15~37℃ 危险温区暴露超过 1.5~2 小时呈指数级爆发繁殖，或生熟砧板刀具混用交叉污染', '进食后 4~24 小时突发脐周阵发性绞痛、水样或血水样腹泻、恶心呕吐与发热', '【后厨 CCP 红线】生食水产须专间专柜 2~6℃ 冷藏且常温摆台严禁超 2 小时；熟制海鲜中心温度须 ≥70℃；水产专用砧板/刀具与即食熟菜严格物理色标隔离。', '三文鱼刺身沙拉、生腌呛虾、冷拼海鲜、醉蟹', 'FDA Bad Bug Book (Vibrio parahaemolyticus) · GB 31654-2021'),
('FHC_006', '冷藏即食熟肉、冷沙拉与乳品单增李斯特菌耐冷增殖', '食源性致病菌', '单核细胞增生李斯特菌 (Listeria monocytogenes)', '沙拉、凉拌菜、火腿、腊肠、奶酪、芝士、鲜牛奶、冰淇淋、即食熟食', 'HIGH', '李斯特菌为耐冷致病菌，在 2~6℃ 冰箱内仍可缓慢生长；开封即食熟肉、冷沙拉、软质奶酪超期冷藏或冷柜清洁不良极易污染', '健康成人呈发热胃肠炎，孕妇、老人及免疫力低下人群可引发败血症、脑膜炎甚至流产', '【后厨 CCP 红线】冷藏即食食品严格执行先进先出与 24h~48h 效期标签，冷柜温度稳定 ≤4℃ 并定期消毒；熟肉制品复热须达到中心温度 ≥70℃。', '轻食沙拉、火腿三明治、切片熟食、鲜奶饮品、软质芝士', 'FDA Bad Bug Book (Listeria monocytogenes) · GB 31654-2021'),
('FHC_007', '隔夜米饭、炒饭与保温热菜蜡样芽孢杆菌呕吐毒素', '食源性致病菌', '蜡样芽孢杆菌 (Bacillus cereus · 耐热呕吐毒素)', '大米、米饭、炒饭、面条、河粉、保温热菜、汤煲、粥', 'HIGH', '芽孢耐常规蒸煮不死，熟米饭或保温热菜在 15~50℃ 温区存放超过 2~4 小时，芽孢萌发繁殖并分泌极耐热的呕吐毒素（炒锅复热无法破坏）', '呕吐型（1~5 小时剧烈恶心呕吐）或腹泻型（8~16 小时水样腹泻、腹痛）', '【后厨 CCP 红线】热藏食物严格保持中心温度 ≥60℃ 且出锅超过 2 小时未售完应及时分装速冷至 ≤4℃；严禁使用在室温过夜的熟米饭制作蛋炒饭。', '扬州炒饭、保温打菜热炒、砂锅粥、隔夜焖面', 'FDA Bad Bug Book (Bacillus cereus) · GB 31654-2021'),
('FHC_008', '未彻底熟透鸡蛋与禽肉沙门氏菌交叉污染风险', '食源性致病菌', '沙门氏菌 (Salmonella spp.)', '鸡蛋、蛋液、鸡肉、鸭肉、肉禽蛋类、溏心蛋、提拉米苏', 'HIGH', '禽蛋外壳及生禽肉易携带沙门氏菌，若炒蛋/煎蛋未全熟、生蛋液制作冷酱或生熟容器交叉污染极易引发群体性食物中毒', '进食后 6~72 小时高热、腹痛、剧烈水样腹泻、恶心呕吐及头痛', '【后厨 CCP 红线】禽肉及蛋类烹调中心温度须 ≥70℃（蛋黄蛋白完全凝固）；接触生蛋壳与生禽肉后必须规范洗手并消毒台面，集体食堂慎用生蛋液冷制菜。', '溏心蛋、温泉蛋、白切鸡、自制蛋黄酱、滑蛋饭', 'FDA Bad Bug Book (Salmonella) · GB 31654-2021'),
('FHC_009', '手工凉拌与熟食切配金黄色葡萄球菌耐热肠毒素', '食源性致病菌', '金黄色葡萄球菌肠毒素 (Staphylococcus aureus)', '凉拌菜、卤味、熟食、奶油蛋糕、三明治、肉松、手撕鸡', 'HIGH', '从业人员手部有破损化脓伤口或未规范佩戴口罩手套直接接触即食凉拌菜/熟食，并在室温放置超 2 小时，产生的肠毒素耐 100℃ 沸水 30 分钟不灭活', '发病极急（进食后 1~6 小时），突发剧烈频繁呕吐、上腹痉挛、虚脱', '【后厨 CCP 红线】严格执行晨检制度（手部外伤、化脓性感染严禁上岗接触即食食品）；凉菜专间操作须戴一次性手套、口罩，现拌现售且严控室温存放 ≤2 小时。', '手撕椒麻鸡、凉拌木耳豆干、奶油甜点、熟食卤味切配', 'FDA Bad Bug Book (Staphylococcus aureus) · GB 31654-2021'),
('FHC_010', '生食或半生贝类水产诺如病毒群体性胃肠炎风险', '食源性致病菌', '诺如病毒 (Norovirus)', '贝类、扇贝、蛤蜊、生蚝、牡蛎、花甲', 'HIGH', '双壳贝类通过滤食极易富集水体中的诺如病毒，仅靠柠檬汁、芥末或短时间白灼无法灭活病毒，极少量病毒颗粒即可引发校园聚集性传播', '潜伏期 12~48 小时，突发喷射性呕吐、水样腹泻、发热与全身肌肉酸痛', '【后厨 CCP 红线】贝类食材须彻底蒸煮至中心温度 ≥85℃ 且持续至少 90 秒（确保贝壳完全张开且肉质熟透）；严禁在校园食堂供应生食生蚝等冷食贝类。', '炭烤生蚝、蒜蓉粉丝扇贝、花甲粉、生腌贝类', 'FDA Bad Bug Book (Norovirus) · CFSA 诺如病毒食源性防控提示'),
('FHC_011', '未彻底煮沸生豆浆皂苷与胰蛋白酶抑制剂“假沸”中毒', '天然毒素', '大豆皂苷 / 胰蛋白酶抑制剂', '豆浆、大豆、黄豆、豆腐脑', 'HIGH', '生豆浆加热至 80~90℃ 时因皂苷受热膨胀产生大量泡沫呈“假沸”现象，若此时停火，皂苷与抗营养因子未破坏，饮用后强烈刺激胃肠道', '饮用后 30 分钟至 1 小时出现恶心、呕吐、腹痛、腹胀及头晕', '【后厨 CCP 红线】豆浆出现泡沫“假沸”后必须调小火继续彻底煮沸至少 5~10 分钟，直至泡沫完全消退、豆腥味彻底消失后方可供应。', '现磨豆浆、早餐豆腐脑、豆浆火锅底料', 'CFSA 国家食品安全风险评估中心生豆浆安全提示'),
('FHC_012', '霉变花生、玉米与坚果黄曲霉毒素 B1 强致癌风险', '天然毒素', '黄曲霉毒素 B1 (Aflatoxin B1 · IARC I类致癌物)', '花生、花生碎、核桃仁、坚果、玉米、食用油', 'CRITICAL', '花生、坚果及谷物受潮发霉滋生黄曲霉，产生耐高温（裂解温度达 280℃）的强肝毒性致癌物黄曲霉毒素 B1，常规蒸煮煎炒无法破坏', '大剂量可致急性中毒性肝炎，长期微量暴露显著诱发原发性肝癌', '【后厨 CCP 红线】花生碎、坚果与粮食须离地离墙防潮密封储藏（相对湿度 <65%）；发现发霉、哈喇味、苦味或虫蛀坚果严禁清洗挑拣后继续使用，须整批报废。', '花生碎奶茶、宫保鸡丁、老醋花生、核桃酥、土榨花生油', 'FDA Bad Bug Book (Aflatoxins) · GB 2761-2017 食品中真菌毒素限量'),
('FHC_013', '鲜黄花菜秋水仙碱类物质急性胃肠刺激风险', '天然毒素', '秋水仙碱 / 二秋水仙碱', '鲜黄花菜、金针菜', 'MEDIUM', '新鲜黄花菜花蕊中含有水溶性类秋水仙碱生物碱，直接生食或未焯水快炒摄入过量可引起急性中毒', '进食后 0.5~4 小时出现口渴、咽干灼热、恶心呕吐、腹痛腹泻，重者血尿', '【后厨 CCP 红线】食堂优先采购干制黄花菜；若使用鲜黄花菜须摘除花蕊、沸水焯烫后用清水充分浸泡 1~2 小时并挤干弃水，彻底炒熟煮透。', '鲜黄花菜炒肉、木须肉配菜、凉拌金针菜', 'CFSA 国家食品安全风险评估中心风险提示'),
('FHC_014', '真空包装/自制低酸发酵肉豆制品肉毒梭菌毒素风险', '食源性致病菌', '肉毒梭菌神经毒素 (Clostridium botulinum)', '火腿、腊肠、卤肉、真空熟食、自制臭豆腐、豆豉、蜂蜜', 'CRITICAL', '厌氧低酸环境下（如涨袋真空熟肉、家庭自制发酵豆制品、常温存放未灭菌卤味）肉毒梭菌繁殖产剧毒神经毒素；1 岁以下婴儿严禁食用蜂蜜', '视力模糊、复视、眼睑下垂、吞咽与发音困难，重者呼吸肌麻痹危及生命', '【后厨 CCP 红线】真空包装熟食出现涨袋、漏气、异味立即销毁；严禁食堂自制发酵臭豆腐/豆酱；冷藏即食真空肉品严格控温 ≤4℃，食用前建议 100℃ 加热 10 分钟以上。', '真空卤味、自制发酵豆制品、腌腊灌肠、罐装低酸食品', 'FDA Bad Bug Book (Clostridium botulinum) · CFSA 肉毒毒素警示'),
('FHC_015', '动物内脏（猪肝/肾）极高嘌呤与重金属残留管控', '天然毒素', '高嘌呤 (>300mg/100g) / 镉铅富集风险', '动物内脏(猪肝)、猪肝、动物内脏、腰花、鸭血、肥肠', 'MEDIUM', '肝脏与肾脏作为代谢解毒器官，嘌呤含量极高且较肌肉更易富集镉、铅等污染物或违规兽药残留', '高尿酸/痛风人群易诱发急性痛风发作；长期高频过量食用增加血脂与重金属暴露负荷', '【后厨 CCP 红线】内脏原料须严格查验动物检疫合格证明与索证索票，充分浸泡清洗并焯水去血沫，烹调须彻底熟透；菜单应标示高嘌呤提示供特殊体质规避。', '老卤爆炒猪肝、猪肝粥、火爆腰花、卤水拼盘', '国家卫健委 WS/T 560-2017 · GB 2762-2022 食品中污染物限量'),
('FHC_016', '生食或半生淡水鱼虾华支睾吸虫（肝吸虫）寄生虫风险', '食源性致病菌', '华支睾吸虫囊蚴 (Clonorchis sinensis)', '淡水鱼肉、草鱼、鲤鱼、鲫鱼、生鱼粥、醉虾', 'HIGH', '淡水鱼虾肌肉中可寄生肝吸虫囊蚴，生食鱼生、滚粥烫鱼片时间不足或生熟砧板混用极易导致感染（蘸芥末、白酒、醋均无法杀死囊蚴）', '慢性胆管炎、肝区隐痛、消化不良，长期重度感染显著增加胆管癌风险', '【后厨 CCP 红线】淡水鱼严禁生食或半生食；烹调鱼片粥/水煮鱼须确保鱼肉完全变白不透明且中心温度 ≥70℃；加工淡水鱼的刀板须与即食菜严格分离。', '生滚鱼片粥、顺德鱼生、酸菜鱼、醉河虾', 'CFSA 寄生虫防控提示 · GB 31654-2021'),
('FHC_017', '未腌透泡菜/酸菜亚硝峰期急性亚硝酸盐中毒风险', '天然毒素', '亚硝酸盐 (高铁血红蛋白血症)', '泡菜、酸菜、泡菜/酸菜、咸菜、隔夜绿叶菜', 'HIGH', '新鲜蔬菜腌制后第 2~7 天处于“亚硝峰期”，亚硝酸盐含量可骤升数十倍；隔夜绿叶熟菜在室温久放经细菌硝酸还原酶作用同样大幅产亚硝酸盐', '头晕乏力、口唇及指尖青紫（肠源性青紫症）、胸闷心悸，大剂量可致呼吸衰竭', '【后厨 CCP 红线】泡菜/酸菜须采购成熟腌渍（>20 天避开亚硝峰期）且具备合格质检的成品；绿叶熟菜现炒现售、不隔夜复热供应。', '酸菜鱼、泡菜炒肉、凉拌咸菜、隔夜清炒青菜', 'CFSA 腌菜亚硝酸盐风险提示 · GB 2762-2022'),
('FHC_018', '反复高温煎炸油脂极性组分超标与反式脂肪风险', '生物胺与腐败', '煎炸油极性组分 (TPM > 27%) / 反式脂肪酸 / 丙烯酰胺', '油炸、氢化植物油/棕榈油、氢化植物油、棕榈油、炸鸡、薯条、油条', 'MEDIUM', '食用油在 >180℃ 反复连续煎炸发生热氧化聚合，极性组分超过 GB 2716 限量 (27%)；氢化植物油含反式脂肪酸显著增加心血管负担', '胃肠刺激、长期摄入增加血脂异常、动脉粥样硬化及心血管疾病风险', '【后厨 CCP 红线】煎炸油温控制在 160~180℃，每日使用快速检测试纸/极性组分仪监测并记录换油台账，色泽发黑、冒浓烟或极性组分接近 27% 立即整锅更换。', '炸鸡排、脆皮肠、油条、薯条、起酥烘焙糕点', 'GB 2716-2018 食品安全国家标准 植物油 · WHO 2023 反式脂肪指南');
