package com.campus.foodsurveillance.service;

import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.model.User;
import com.campus.foodsurveillance.util.JwtUtil;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.Objects;

/** Public site only. All grant changes and sign-ins lock sys_user before site_account_state. */
@Service
@RequiredArgsConstructor
public class SiteAccounts {
    private final JdbcTemplate db;
    private final JwtUtil jwt;
    /** One-time transition: retire legacy password + OTP even if no device has been paired. */
    @Transactional
    public void configureOwner() {
        String old = db.queryForObject("SELECT password FROM sys_user WHERE id=1 FOR UPDATE",String.class);
        int existing = db.queryForObject("SELECT COUNT(*) FROM site_owner_binding WHERE user_id=1",Integer.class);
        if (existing == 0) {
            db.update("INSERT INTO site_owner_binding(user_id,user_handle) VALUES(1,RANDOM_BYTES(32))");
        }
        if (existing == 0 || !"!".equals(old)) {
            db.update("UPDATE sys_user SET password='!' WHERE id=1");
            db.update("""
                    INSERT INTO site_owner_factor(user_id,credential_tag) VALUES(1,'retired')
                    ON DUPLICATE KEY UPDATE credential_tag='retired',last_step=-1
                    """);
            invalidate(1);
        }
    }

    void invalidate(long id) {
        db.update("""
                INSERT INTO site_account_state(user_id,access_version) VALUES(?,1)
                ON DUPLICATE KEY UPDATE access_version=access_version+1,last_active_at=NULL
                """, id);
    }

    /** The caller locks the user, checks the version, and keeps suspension/merchant state intact. */
    public void forceOut(long id) {
        invalidate(id);
        write(Action.FORCE_LOGOUT, id, Objects.requireNonNull(UserContext.getCurrentUserId()), null, null);
    }

    /** Only called for a newly inserted public registration, before its first session. */
    @Transactional(propagation = Propagation.MANDATORY)
    public String registerPersonalAccount(User user) {
        long id = user.getId();
        if (id <= 6 || !"STUDENT".equals(user.getRole()) || "admin".equalsIgnoreCase(user.getUsername()))
            throw new IllegalStateException("注册账号无效");
        record(Action.REGISTER, id);
        String code = RecoveryCodes.insert(db, id, 0, false);
        record(Action.RECOVERY_CREATED, id);
        return code;
    }

    void assistedRecovery(long subject) {
        write(Action.RECOVERY_ASSIST, subject, 1L, null, null);
    }

    public enum Action {
        REGISTER, LOGIN_SUCCESS, LOGIN_FAILED, LOGIN_LOCKED, LOGIN_DISABLED, LOGOUT,
        PASSWORD_CHANGED, PASSWORD_RESET, RECOVERY_CREATED, PASSWORD_CHECK_FAILED, RECOVERY_ASSIST,
        SUSPEND, RESTORE, ASSIGN, UNASSIGN, MFA_FAILED, CONFIRM_FAILED, FORCE_LOGOUT, ALERT_ACK, KEY_BOUND, KEY_RECOVERY, KEY_FAILED
    }

    public void record(Action action, Long subject) {
        write(action, subject, null, null, null);
    }

    private void write(Action action, Long subject, Long operator, Long previousStall, Long stall) {
        db.update("""
                INSERT INTO site_auth_event(action,subject_id,operator_id,previous_stall_id,stall_id)
                VALUES(?,?,?,?,?)
                """, action.name(), subject, operator, previousStall, stall);
    }

    public record Access(boolean suspended, long version) {}

    public Access lockedAccess(long id) {
        var rows = db.query("SELECT suspended,access_version FROM site_account_state WHERE user_id=? FOR UPDATE",
                (rs, n) -> new Access(rs.getBoolean(1), rs.getLong(2)), id);
        return rows.isEmpty() ? new Access(false, 0) : rows.get(0);
    }

    // Null lets a rejected attempt commit its audit event before the caller reports failure.
    @Transactional
    public String signIn(User user) {
        long id = user.getId();
        var matches = db.query("SELECT role,stall_id,password FROM sys_user WHERE id=? FOR UPDATE",
                (rs, n) -> Objects.equals(user.getRole(), rs.getString(1))
                        && Objects.equals(user.getStallId(), rs.getObject(2, Long.class))
                        && Objects.equals(user.getPassword(), rs.getString(3)), id);
        if (matches.isEmpty() || !matches.get(0) || (id >= 2 && id <= 6)) {
            record(Action.LOGIN_FAILED, id);
            return null;
        }
        Access access = lockedAccess(id);
        if (access.suspended()) {
            record(Action.LOGIN_DISABLED, id);
            return null;
        }
        if ("ADMIN".equalsIgnoreCase(user.getRole()) || id == 1L) {
            record(Action.LOGIN_FAILED, id);
            return null;
        }
        return issue(user, access.version());
    }

    // Only called after a verified device assertion, with the owner and session rows locked.
    String ownerSession(User owner, long version) {
        if (!Long.valueOf(1).equals(owner.getId()) || !"ADMIN".equals(owner.getRole())
                || !"admin".equals(owner.getUsername())) throw new IllegalStateException("站主配置不正确");
        invalidate(1);
        return issue(owner, version + 1);
    }

    private String issue(User user, long version) {
        long id = user.getId();
        String token = jwt.generateToken(id, user.getUsername(), user.getRole(), user.getStallId(), version);
        db.update("""
                INSERT INTO site_account_state(user_id,last_login_at,last_active_at) VALUES(?,NOW(3),NOW(3))
                ON DUPLICATE KEY UPDATE last_login_at=NOW(3),last_active_at=NOW(3)
                """, id);
        record(Action.LOGIN_SUCCESS, id);
        return token;
    }

    /** Caller has locked and checked the target and the administrator in the same transaction. */
    public void change(long subject, Action action, Long previousStall, Long stall) {
        boolean suspended = action == Action.SUSPEND;
        db.update("""
                INSERT INTO site_account_state(user_id,suspended,access_version) VALUES(?,?,1)
                ON DUPLICATE KEY UPDATE suspended=?,access_version=access_version+1
                """, subject, suspended, suspended);
        write(action, subject, Objects.requireNonNull(UserContext.getCurrentUserId()), previousStall, stall);
    }
}
