package com.campus.foodsurveillance;

import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.dto.RegisterDTO;
import com.campus.foodsurveillance.mapper.UserMapper;
import com.campus.foodsurveillance.service.impl.UserServiceImpl;
import com.campus.foodsurveillance.util.JwtUtil;
import org.springframework.test.util.ReflectionTestUtils;
import com.campus.foodsurveillance.service.AccountPasswords;
import com.campus.foodsurveillance.service.SiteAccounts;
import com.campus.foodsurveillance.util.RedisUtil;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.annotation.Transactional;

import java.nio.file.Path;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

@SpringBootTest
@Transactional
@EnabledIfEnvironmentVariable(named = "FOOD_TEST_MYSQL_DIR", matches = ".+")
class AccountPasswordsTest {
    @Autowired JdbcTemplate db;
    @Autowired SiteAccounts accounts;
    @Autowired UserMapper users;
    @Autowired PasswordEncoder encoder;
    private final RedisUtil redis = mock(RedisUtil.class);
    private final String name = "qa_" + UUID.randomUUID();
    private final String current = UUID.randomUUID().toString();
    private final String replacement = UUID.randomUUID().toString();
    private AccountPasswords passwords;
    private long id;

    @BeforeEach void isolated() throws Exception {
        Path expected = Path.of(System.getenv("FOOD_TEST_MYSQL_DIR")).toRealPath();
        assertTrue(expected.getParent().getFileName().toString().startsWith("food-demo-"));
        assertEquals(expected, Path.of(db.queryForObject("SELECT @@datadir", String.class)).toRealPath());
        db.update("INSERT INTO sys_user(username,password,role) VALUES(?,?,'TEACHER')", name, encoder.encode(current));
        id = db.queryForObject("SELECT id FROM sys_user WHERE username=?", Long.class, name);
        assertTrue(id > 6);
        when(redis.recordLoginFailure(anyString(), eq(300L))).thenReturn(1L);
        passwords = new AccountPasswords(db, accounts, encoder, redis);
    }

    @AfterEach void clear() { UserContext.clear(); }

    @Test void registrationCreatesOneRedeemableCodeWithoutLoggingInOrReplacingItOnRetry() {
        // Use the public registration branch inside this test's already isolated transaction.
        var service = new UserServiceImpl(encoder, mock(JwtUtil.class), redis, accounts);
        ReflectionTestUtils.setField(service, "baseMapper", users);
        ReflectionTestUtils.setField(service, "publicSite", true);
        var form = new RegisterDTO();
        form.setUsername("new_" + name);
        form.setPassword(current);
        form.setRole("ADMIN");
        var result = service.register(form);
        assertEquals("STUDENT", result.role());
        assertFalse(result.toString().contains(result.recoveryCode()));
        assertTrue(result.recoveryCode().matches("[A-F0-9]{4}(-[A-F0-9]{4}){7}"));
        assertEquals(1, db.queryForObject("""
                SELECT COUNT(*) FROM site_password_recovery WHERE user_id=? AND access_version=0
                AND purpose='SAVED' AND expires_at IS NULL AND CHAR_LENGTH(code_hash)=64
                """, Integer.class, result.id()));
        assertEquals(java.util.List.of("REGISTER", "RECOVERY_CREATED"), db.queryForList(
                "SELECT action FROM site_auth_event WHERE subject_id=? ORDER BY id", String.class, result.id()));
        assertThrows(IllegalArgumentException.class, () -> service.register(form));
        assertEquals(200, passwords.reset(result.username(), result.recoveryCode(), replacement).getCode());
        assertEquals(400, passwords.reset(result.username(), result.recoveryCode(), current).getCode());
    }

    private void owner() {
        UserContext.setCurrentUserId(1L);
        UserContext.setCurrentUserRole("ADMIN");
    }

    @Test void onlyOwnerCanAssistAndExpiredCodeDoesNotDisplacePersonalCode() {
        var personal = passwords.manage(id, 0L, current, null, false).getData();
        assertEquals(403, passwords.assist(id, 0L).getCode());
        owner();
        assertEquals(409, passwords.assist(id, 1L).getCode());
        var temporary = passwords.assist(id, 0L).getData();
        assertFalse(temporary.toString().contains(temporary.recoveryCode()));
        assertEquals(2, db.queryForObject("SELECT COUNT(*) FROM site_password_recovery WHERE user_id=?", Integer.class, id));
        assertEquals(1, db.queryForObject("""
                SELECT COUNT(*) FROM site_password_recovery WHERE user_id=? AND purpose='ASSISTED'
                AND TIMESTAMPDIFF(SECOND, created_at, expires_at)=600
                """, Integer.class, id));
        db.update("UPDATE site_password_recovery SET expires_at=NOW(3) WHERE user_id=? AND purpose='ASSISTED'", id);
        assertEquals(400, passwords.reset(name, temporary.recoveryCode(), replacement).getCode());
        assertEquals(200, passwords.reset(name, personal.recoveryCode(), replacement).getCode());
        assertEquals(1L, accounts.lockedAccess(id).version());
        assertEquals(400, passwords.reset(name, personal.recoveryCode(), current).getCode());
        assertEquals(401, passwords.manage(id, 0L, replacement, null, false).getCode());
        verify(redis).clearFailures(startsWith("auth:login:fail:"));
    }

    @Test void suspendedUnknownAndDisabledRolesDoNotDiscloseAccountState() {
        var saved = passwords.manage(id, 0L, current, null, false).getData().recoveryCode();
        String generic = passwords.reset("nonexistent", saved, replacement).getMessage();
        db.update("INSERT INTO site_account_state(user_id,suspended) VALUES(?,1)", id);
        assertEquals(generic, passwords.reset(name, saved, replacement).getMessage());
        owner();
        assertEquals(409, passwords.assist(id, 0L).getCode());
        db.update("UPDATE site_account_state SET suspended=0 WHERE user_id=?", id);
        db.update("UPDATE sys_user SET role='ADMIN' WHERE id=?", id);
        assertEquals(generic, passwords.reset(name, saved, replacement).getMessage());
        assertEquals(400, passwords.assist(id, 0L).getCode());
        assertEquals(403, passwords.manage(id, 0L, current, replacement, true).getCode());
        assertEquals(403, passwords.manage(1L, 0L, current, replacement, true).getCode());
    }

    @Test void throttlingAndPasswordRulesPreserveCurrentCode() {
        var saved = passwords.manage(id, 0L, current, null, false).getData().recoveryCode();
        for (String invalid : new String[] { "short", " ".repeat(10), "食".repeat(25), current, saved })
            assertEquals(400, passwords.reset(name, saved, invalid).getCode());
        when(redis.recordLoginFailure(anyString(), eq(300L))).thenReturn(6L);
        assertEquals(429, passwords.manage(id, 0L, current, replacement, true).getCode());
        assertEquals(400, passwords.reset(name, saved, replacement).getCode());
        when(redis.recordLoginFailure(anyString(), eq(300L))).thenReturn(null);
        assertThrows(DataAccessResourceFailureException.class, () -> passwords.reset(name, saved, replacement));
        assertEquals(0L, accounts.lockedAccess(id).version());
        when(redis.recordLoginFailure(anyString(), eq(300L))).thenReturn(1L);
        assertEquals(200, passwords.reset(name, saved, "食".repeat(24)).getCode());
    }
}
