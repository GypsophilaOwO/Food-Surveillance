-- Only the public site uses this schema. Existing accounts start enabled at revision 0.
-- No backfill of visits, login events or registration events.
CREATE TABLE IF NOT EXISTS site_account_state (
    user_id BIGINT NOT NULL PRIMARY KEY,
    suspended BOOLEAN NOT NULL DEFAULT FALSE,
    access_version BIGINT NOT NULL DEFAULT 0,
    last_login_at DATETIME(3),
    last_active_at DATETIME(3),
    KEY idx_account_active (last_active_at),
    CONSTRAINT fk_site_account FOREIGN KEY (user_id) REFERENCES sys_user(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Store identifiers, action and time only. No request payloads or free-form fields.
CREATE TABLE IF NOT EXISTS site_auth_event (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    occurred_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    action VARCHAR(24) NOT NULL,
    subject_id BIGINT,
    operator_id BIGINT,
    previous_stall_id BIGINT,
    stall_id BIGINT,
    KEY idx_auth_time (occurred_at, id),
    KEY idx_auth_subject (subject_id, id),
    KEY idx_auth_action (action, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
