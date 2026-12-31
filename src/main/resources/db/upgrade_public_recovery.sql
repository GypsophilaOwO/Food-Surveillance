-- No changes to users, sessions, or owner device records.
CREATE TABLE IF NOT EXISTS site_password_recovery (
    user_id BIGINT NOT NULL,
    purpose VARCHAR(12) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    code_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    access_version BIGINT NOT NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    expires_at DATETIME(3) NULL,
    PRIMARY KEY (user_id, purpose),
    CONSTRAINT fk_password_recovery_user FOREIGN KEY (user_id) REFERENCES sys_user(id),
    CHECK (user_id > 6),
    CHECK ((purpose='SAVED' AND expires_at IS NULL) OR (purpose='ASSISTED' AND expires_at IS NOT NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
