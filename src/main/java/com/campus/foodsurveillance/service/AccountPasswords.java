package com.campus.foodsurveillance.service;

import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.service.SiteAccounts.Action;
import com.campus.foodsurveillance.util.JwtUtil;
import com.campus.foodsurveillance.util.RedisUtil;
import lombok.RequiredArgsConstructor;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/** Only established public password accounts. Login and owner commands use the same lock order. */
@Service
@RequiredArgsConstructor
@ConditionalOnProperty(name = "food.public-site", havingValue = "true")
public class AccountPasswords {
    private static final Set<String> ROLES = Set.of("STUDENT", "TEACHER", "STALL_STAFF");
    private static final String REJECTED = "账号或恢复码无效。请核对后再试，连续失败请等 5 分钟。";
    private static final SecureRandom RANDOM = new SecureRandom();
    private final JdbcTemplate db;
    private final SiteAccounts accounts;
    private final PasswordEncoder passwords;
    private final RedisUtil redis;

    public record Receipt(String username, String recoveryCode) {
        @Override public String toString() { return "Receipt[redacted]"; }
    }

    private record Account(long id, String name, String role, String hash) {
        @Override public String toString() { return "Account[redacted]"; }
    }

    public static boolean acceptable(String value) {
        return value != null && !value.isBlank() && value.length() >= 10 && value.length() <= 72
                && value.getBytes(StandardCharsets.UTF_8).length <= 72;
    }

    private Account lock(Long id, String username) {
        var rows = db.query("SELECT id, username, role, password FROM sys_user WHERE "
                        + (id == null ? "username=?" : "id=?") + " AND id>6 FOR UPDATE",
                (rs,n) -> new Account(rs.getLong(1), rs.getString(2), rs.getString(3), rs.getString(4)),
                id == null ? username : id);
        if (rows.size() != 1) return null;
        Account account = rows.get(0);
        return ROLES.contains(account.role()) && !account.name().equalsIgnoreCase("admin")
                && account.hash().matches("^\\$2[aby]\\$[0-9]{2}\\$[./A-Za-z0-9]{53}$") ? account : null;
    }

    private boolean allowed(String key) {
        Long attempts = redis.recordLoginFailure(key, 300);
        if (attempts == null) throw new DataAccessResourceFailureException("无法核验尝试次数");
        return attempts <= 5;
    }

    private static String accountKey(String name) {
        return JwtUtil.sha256Hex(name.toLowerCase(Locale.ROOT));
    }

    private static String digest(long id, String code) {
        return JwtUtil.sha256Hex("account-recovery:" + id + ":" + code);
    }

    // Keep the personal recovery code valid when a short-lived support code is issued.
    private Receipt issue(Account user, long version, boolean assisted) {
        byte[] random = new byte[16];
        RANDOM.nextBytes(random);
        String code = HexFormat.of().withUpperCase().formatHex(random);
        String purpose = assisted ? "ASSISTED" : "SAVED";
        db.update("DELETE FROM site_password_recovery WHERE user_id=? AND purpose=?", user.id(), purpose);
        db.update("""
                INSERT INTO site_password_recovery(user_id,purpose,code_hash,access_version,expires_at)
                VALUES(?,?,?,?,IF(?,NOW(3) + INTERVAL 10 MINUTE,NULL))
                """, user.id(), purpose, digest(user.id(),code), version, assisted);
        return new Receipt(user.name(), code.replaceAll("(.{4})(?!$)", "$1-"));
    }

    /** A missing new password must never turn a change request into a code request. */
    @Transactional
    public Result<Receipt> manage(Long id, Long version, String currentPassword, String nextPassword, boolean change) {
        if (id == null || id <= 6 || version == null) return Result.error(403, "此账号不支持密码操作");
        if (change && !acceptable(nextPassword)) return invalidPassword();
        Account user = lock(id, null);
        if (user == null) return Result.error(403, "此账号不支持密码操作");
        var access = accounts.lockedAccess(id);
        if (access.suspended() || access.version() != version) return Result.error(401, "登录已失效，请重新登录");
        String key = "auth:password:check:" + id;
        if (!allowed(key)) return Result.error(429, "尝试次数过多，请等 5 分钟再试");
        if (currentPassword == null || currentPassword.isBlank() || currentPassword.length() > 72
                || currentPassword.getBytes(StandardCharsets.UTF_8).length > 72
                || !passwords.matches(currentPassword,user.hash())) {
            accounts.record(Action.PASSWORD_CHECK_FAILED, id);
            return Result.error(400, "当前密码不正确，请核对后重试");
        }
        redis.clearFailures(key);
        if (change) return replace(user,access.version(),nextPassword,Action.PASSWORD_CHANGED);
        db.update("DELETE FROM site_password_recovery WHERE user_id=? AND purpose='ASSISTED'", id);
        accounts.record(Action.RECOVERY_CREATED,id);
        return Result.success(issue(user,access.version(),false));
    }

    /** Called after a fresh, request-bound owner passkey confirmation inside ChangeJournal. */
    @Transactional(propagation = org.springframework.transaction.annotation.Propagation.MANDATORY)
    public Result<Receipt> assist(long id, long version) {
        if (!UserContext.isAdmin() || !Long.valueOf(1).equals(UserContext.getCurrentUserId()))
            return Result.error(403, "仅站主可协助找回");
        Account user = lock(id,null);
        if (user == null) return Result.error(400,"此账号不支持协助找回");
        var access = accounts.lockedAccess(user.id());
        if (access.suspended() || access.version() != version)
            return Result.error(409, "账号状态已变化，请刷新并重新核实");
        accounts.assistedRecovery(id);
        return Result.success(issue(user,version,true));
    }

    @Transactional
    public Result<Receipt> reset(String username, String supplied, String nextPassword) {
        if (!acceptable(nextPassword)) return invalidPassword();
        if (username == null || username.isBlank() || username.length() > 50 || supplied == null
                || supplied.length() > 80) return Result.error(400, REJECTED);
        String code = supplied.replaceAll("[\\s-]", "").toUpperCase(Locale.ROOT);
        if (!code.matches("[0-9A-F]{32}")) return Result.error(400, REJECTED);
        Account user = lock(null, username.trim());
        String key = "auth:password:reset:" + accountKey(user == null ? username.trim() : user.name());
        if (!allowed(key)) return Result.error(400, REJECTED);
        long id = user == null ? 0 : user.id();
        var access = accounts.lockedAccess(id);
        List<String> hashes = db.queryForList("""
                SELECT code_hash FROM site_password_recovery
                WHERE user_id=? AND access_version=? AND
                 (purpose='SAVED' OR (purpose='ASSISTED' AND expires_at>NOW(3))) FOR UPDATE
                """, String.class,id,access.version());
        byte[] candidate = digest(id,code).getBytes(StandardCharsets.US_ASCII);
        boolean matched = false;
        for (String hash : hashes) matched |= MessageDigest.isEqual(candidate,hash.getBytes(StandardCharsets.US_ASCII));
        if (user == null || access.suspended() || !matched) return Result.error(400, REJECTED);
        if (nextPassword.replaceAll("[\\s-]", "").equalsIgnoreCase(code)) return invalidPassword();
        return replace(user,access.version(),nextPassword,Action.PASSWORD_RESET);
    }

    private Result<Receipt> invalidPassword() {
        return Result.error(400, "请使用不同于恢复码的新密码，至少 10 个字符，最多 72 个 UTF-8 字节");
    }

    private Result<Receipt> replace(Account user, long version, String password, Action action) {
        if (passwords.matches(password,user.hash())) return Result.error(400, "新密码不能与原密码相同");
        db.update("UPDATE sys_user SET password=? WHERE id=?", passwords.encode(password),user.id());
        accounts.invalidate(user.id());
        db.update("DELETE FROM site_password_recovery WHERE user_id=?", user.id());
        accounts.record(action,user.id());
        var receipt = issue(user,version+1,false);
        String accountKey = accountKey(user.name());
        redis.clearFailures("auth:login:fail:" + accountKey);
        redis.clearFailures("auth:password:reset:" + accountKey);
        redis.clearFailures("auth:password:check:" + user.id());
        return Result.success(receipt);
    }
}
