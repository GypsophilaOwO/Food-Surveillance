-- v2.5.2. Public instance only. The host tool alone issues short-lived approvals.
CREATE TABLE IF NOT EXISTS site_owner_binding (
    user_id BIGINT PRIMARY KEY,
    user_handle BINARY(32) NOT NULL,
    generation BIGINT NOT NULL DEFAULT 0,
    permit_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    valid_until TIMESTAMP NULL,
    replace_all BOOLEAN NOT NULL DEFAULT FALSE,
    CHECK (user_id=1),
    CONSTRAINT fk_binding_owner FOREIGN KEY (user_id) REFERENCES sys_user(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS site_owner_device (
    credential_id VARBINARY(1023) PRIMARY KEY,
    user_id BIGINT NOT NULL,
    public_key BLOB NOT NULL,
    sign_count BIGINT UNSIGNED NOT NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    last_used_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    CHECK (user_id=1),
    CONSTRAINT fk_device_binding FOREIGN KEY (user_id) REFERENCES site_owner_binding(user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
