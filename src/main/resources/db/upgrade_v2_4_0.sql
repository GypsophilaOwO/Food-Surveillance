USE food_surveillance_db;
SET NAMES utf8mb4;

-- 只保存新复核的首次结果。旧单不回填回执。
CREATE TABLE IF NOT EXISTS inspection_review_receipt (
    request_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    inspection_id BIGINT NOT NULL,
    payload_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    response_snapshot TEXT NOT NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    KEY idx_review_receipt_inspection (inspection_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='监管员复核操作首次成功回执';
