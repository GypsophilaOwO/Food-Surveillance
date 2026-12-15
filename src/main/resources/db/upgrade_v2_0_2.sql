USE food_surveillance_db;
SET NAMES utf8mb4;

-- v2.0.2 只添加辅助表，不为旧记录推断来源、历史扣分或请求编号。
CREATE TABLE IF NOT EXISTS inspection_accounting (
    inspection_id BIGINT NOT NULL PRIMARY KEY,
    risk_debit DECIMAL(5,2) NOT NULL DEFAULT 0 COMMENT '实际扣除且尚未退回的风险分',
    rejection_debit DECIMAL(5,2) NOT NULL DEFAULT 0 COMMENT '本单实际扣除的驳回分',
    report_snapshot MEDIUMTEXT NULL COMMENT '首次建档时的单菜或批量报告'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS inspection_request_receipt (
    request_key CHAR(64) NOT NULL PRIMARY KEY,
    payload_hash CHAR(64) NOT NULL,
    inspection_id BIGINT NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_receipt_inspection (inspection_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS inspection_review_history (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    inspection_id BIGINT NOT NULL,
    reviewer_id BIGINT NULL,
    human_verdict VARCHAR(20) NOT NULL,
    corrected_level VARCHAR(20) NOT NULL,
    review_note VARCHAR(500) NULL,
    sync_work_order TINYINT NOT NULL,
    previous_status VARCHAR(20) NOT NULL,
    resulting_status VARCHAR(20) NOT NULL,
    reviewed_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    KEY idx_review_history (inspection_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
