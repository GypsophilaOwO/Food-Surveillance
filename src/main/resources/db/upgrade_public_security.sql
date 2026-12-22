-- Public v2.5.1. No passwords, seed, codes, tokens, IP addresses or health records here.
CREATE TABLE IF NOT EXISTS site_owner_factor (
    user_id BIGINT PRIMARY KEY,
    credential_tag CHAR(64) NOT NULL,
    last_step BIGINT NOT NULL DEFAULT -1,
    acknowledged_event BIGINT NOT NULL DEFAULT 0,
    CHECK (user_id=1),
    CONSTRAINT fk_owner_factor FOREIGN KEY (user_id) REFERENCES sys_user(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS site_admin_change (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    occurred_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    operator_id BIGINT NOT NULL,
    action VARCHAR(48) NOT NULL,
    target_id BIGINT,
    before_state JSON,
    after_state JSON,
    KEY idx_change_target(action,target_id,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Keep the original job, including its ID. A tombstone removes it from all public lists.
CREATE TABLE IF NOT EXISTS site_archived_job (
    job_id BIGINT PRIMARY KEY,
    archived_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    CONSTRAINT fk_archived_job FOREIGN KEY (job_id) REFERENCES job_position(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
