-- ====================================================================
-- AI 风控策略中心与人机协同复核闭环增量迁移脚本（可重复幂等执行）
-- 1. sys_ai_policy_config：全站可热更新的 AI 预警分数线、复核置信下限、自动通告与容灾切换策略表
-- 2. ai_review_feedback：低置信度/高危巡检工单的人工复核与纠偏审计记录表
-- ====================================================================
USE food_surveillance_db;

CREATE TABLE IF NOT EXISTS sys_ai_policy_config (
    id BIGINT NOT NULL COMMENT '固定主键ID=1(全局生效策略)',
    policy_mode VARCHAR(32) NOT NULL DEFAULT 'BALANCED' COMMENT '策略模式: CAMPUS_STRICT(校园严管), BALANCED(日常均衡), RELAXED_PILOT(低打扰试运行), CUSTOM(自定义)',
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

INSERT IGNORE INTO sys_ai_policy_config (
    id, policy_mode, auto_bulletin_threshold, pending_order_threshold,
    review_confidence_floor, auto_bulletin_enabled, force_rule_fallback,
    default_scan_temp, default_scan_hours, updated_by
) VALUES (
    1, 'BALANCED', 80.00, 55.00, 0.780, 1, 0, 32.0, 4.0, 'admin'
);

CREATE TABLE IF NOT EXISTS ai_review_feedback (
    id BIGINT NOT NULL AUTO_INCREMENT COMMENT '主键ID',
    inspection_id BIGINT NOT NULL COMMENT '关联巡检工单ID(hazard_inspection_log.id)',
    dish_id BIGINT DEFAULT NULL COMMENT '关联菜品ID',
    stall_id BIGINT DEFAULT NULL COMMENT '关联档口ID',
    ai_predicted_level VARCHAR(20) NOT NULL COMMENT 'AI原始预测等级',
    ai_risk_score DECIMAL(5,2) DEFAULT NULL COMMENT 'AI原始风险评分',
    human_verdict VARCHAR(20) NOT NULL COMMENT '人工复核结论: ACCURATE(判准采纳), FALSE_POSITIVE(误报偏严), FALSE_NEGATIVE(漏报偏松)',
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

-- 基于库内真实存在的巡检记录种子初始化若干典型人工复核样本（幂等插入）
INSERT IGNORE INTO ai_review_feedback (
    inspection_id, dish_id, stall_id, ai_predicted_level, ai_risk_score,
    human_verdict, corrected_level, review_note, reviewer_id, reviewer_name
)
SELECT
    h.id, h.dish_id, h.stall_id, h.ml_predicted_level, h.composite_risk_score,
    'ACCURATE', h.ml_predicted_level,
    '现场快检与留样台账核验一致，确认 AI 风险分级准确，按工单要求督促整改',
    1, 'admin'
FROM hazard_inspection_log h
WHERE h.ml_predicted_level IN ('HIGH_HAZARD', 'MEDIUM_RISK')
ORDER BY h.id ASC
LIMIT 4;

INSERT IGNORE INTO ai_review_feedback (
    inspection_id, dish_id, stall_id, ai_predicted_level, ai_risk_score,
    human_verdict, corrected_level, review_note, reviewer_id, reviewer_name
)
SELECT
    h.id, h.dish_id, h.stall_id, h.ml_predicted_level, h.composite_risk_score,
    'FALSE_POSITIVE', 'LOW_RISK',
    '复查确认该批次菠菜已严格执行沸水焯烫去草酸工艺，实际风险可控，予以纠偏降级备案',
    1, 'admin'
FROM hazard_inspection_log h
WHERE h.ml_predicted_level = 'MEDIUM_RISK'
  AND h.id NOT IN (SELECT inspection_id FROM ai_review_feedback)
ORDER BY h.id DESC
LIMIT 1;
