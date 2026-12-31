package com.campus.foodsurveillance.service;

import com.campus.foodsurveillance.util.JwtUtil;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;

import java.security.SecureRandom;
import java.util.HexFormat;

/** The caller owns the account transaction. A first issue must not replace an existing code. */
final class RecoveryCodes {
    private RecoveryCodes() {}
    private static final SecureRandom RANDOM = new SecureRandom();

    static String digest(long id, String code) {
        return JwtUtil.sha256Hex("account-recovery:" + id + ":" + code);
    }

    static String insert(JdbcTemplate db, long id, long version, boolean assisted) {
        byte[] random = new byte[16];
        RANDOM.nextBytes(random);
        String code = HexFormat.of().withUpperCase().formatHex(random);
        int rows = db.update("""
                INSERT INTO site_password_recovery(user_id,purpose,code_hash,access_version,expires_at)
                VALUES(?,?,?,?,IF(?,NOW(3) + INTERVAL 10 MINUTE,NULL))
                """, id, assisted ? "ASSISTED" : "SAVED", digest(id, code), version, assisted);
        if (rows != 1) throw new DataIntegrityViolationException("无法保存恢复码");
        return code.replaceAll("(.{4})(?!$)", "$1-");
    }
}
