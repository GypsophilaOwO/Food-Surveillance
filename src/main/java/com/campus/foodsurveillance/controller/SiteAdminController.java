package com.campus.foodsurveillance.controller;

import com.campus.foodsurveillance.annotation.RequireRole;
import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.service.SiteAccounts;
import com.campus.foodsurveillance.service.SiteAccounts.Action;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.PositiveOrZero;
import lombok.RequiredArgsConstructor;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.core.RedisCallback;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.lang.management.ManagementFactory;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;

@RestController
@ConditionalOnProperty(name = "food.public-site", havingValue = "true")
@RequiredArgsConstructor
@RequestMapping("/admin/site")
public class SiteAdminController {
    private final JdbcTemplate db;
    private final StringRedisTemplate redis;
    private final SiteAccounts accounts;

    private static final String ACCOUNTS = """
             FROM sys_user u LEFT JOIN site_account_state a ON u.id=a.user_id
             LEFT JOIN canteen_stall s ON u.stall_id=s.id
             WHERE (u.id=1 OR u.id>6)
            """;
    private static final String ACTIVE = "(IFNULL(a.suspended,0)=0 AND a.last_active_at > NOW(3)-INTERVAL 5 MINUTE)";

    @RequireRole({"ADMIN"})
    @GetMapping("/overview")
    public Result<?> overview() {
        if (!UserContext.isAdmin()) return Result.error(403, "仅管理员可查看运行状态");
        var data = db.queryForMap("""
                SELECT COUNT(*) AS total, COUNT(IF(a.suspended=1,1,NULL)) AS suspended,
                       COUNT(IF(%s,1,NULL)) AS active, DATE_FORMAT(NOW(),'%%Y-%%m-%%d %%H:%%i:%%s') AS asOf
                """.formatted(ACTIVE) + ACCOUNTS);
        data.putAll(db.queryForMap("""
                SELECT COUNT(IF(action='LOGIN_SUCCESS',1,NULL)) AS successful,
                       COUNT(IF(action IN ('LOGIN_FAILED','LOGIN_LOCKED','LOGIN_DISABLED'),1,NULL)) AS rejected
                  FROM site_auth_event WHERE occurred_at >= NOW(3)-INTERVAL 24 HOUR
                """));
        data.put("firstEventAt", db.queryForObject("""
                SELECT DATE_FORMAT(MIN(occurred_at),'%Y-%m-%d %H:%i:%s') FROM site_auth_event
                """, String.class));
        data.put("trend", db.queryForList("""
                SELECT DATE_FORMAT(occurred_at,'%Y-%m-%d') AS dayLabel,
                       COUNT(IF(action='LOGIN_SUCCESS',1,NULL)) AS successful,
                       COUNT(IF(action IN ('LOGIN_FAILED','LOGIN_LOCKED','LOGIN_DISABLED'),1,NULL)) AS rejected
                  FROM site_auth_event WHERE occurred_at >= CURRENT_DATE-INTERVAL 6 DAY
                 GROUP BY dayLabel ORDER BY dayLabel
                """));
        data.put("uptimeSeconds", ManagementFactory.getRuntimeMXBean().getUptime() / 1000);
        try {
            data.put("redis", "PONG".equals(redis.execute((RedisCallback<String>) connection -> connection.ping())));
        } catch (DataAccessException ignored) {
            data.put("redis", false);
        }
        return Result.success(data);
    }

    @RequireRole({"ADMIN"})
    @GetMapping("/accounts")
    @Transactional(readOnly = true)
    public Result<?> accounts(@RequestParam(defaultValue = "1") int page,
                              @RequestParam(defaultValue = "12") int size,
                              @RequestParam(defaultValue = "") String keyword,
                              @RequestParam(defaultValue = "") String role,
                              @RequestParam(defaultValue = "") String status) {
        if (!UserContext.isAdmin()) return Result.error(403, "仅管理员可查看账号");
        if (keyword.length() > 50 || !Set.of("", "STUDENT", "STALL_STAFF", "ADMIN", "TEACHER").contains(role)
                || !Set.of("", "active", "suspended").contains(status)) return Result.error(400, "筛选条件无效");
        String filter = ACCOUNTS;
        List<Object> params = new ArrayList<>();
        if (!keyword.isBlank()) {
            filter += " AND LOCATE(?,u.username)>0";
            params.add(keyword.trim());
        }
        if (!role.isEmpty()) {
            filter += " AND u.role=?";
            params.add(role);
        }
        if ("active".equals(status)) filter += " AND " + ACTIVE;
        if ("suspended".equals(status)) filter += " AND a.suspended=1";
        return page(page, size, """
                SELECT u.id,u.username,u.role,u.stall_id AS stallId,s.stall_name AS stallName,
                       IFNULL(a.suspended,0) AS suspended, IFNULL(a.access_version,0) AS accessVersion,
                       DATE_FORMAT(u.create_time,'%Y-%m-%d %H:%i:%s') AS createdAt,
                       DATE_FORMAT(a.last_login_at,'%Y-%m-%d %H:%i:%s') AS lastLoginAt,
                       DATE_FORMAT(a.last_active_at,'%Y-%m-%d %H:%i:%s') AS lastActiveAt,
                """ + " IF(" + ACTIVE + ",1,0) AS active ", filter, "u.id DESC", params);
    }

    @RequireRole({"ADMIN"})
    @GetMapping("/events")
    @Transactional(readOnly = true)
    public Result<?> events(@RequestParam(defaultValue = "1") int page, @RequestParam(defaultValue = "12") int size,
                            @RequestParam(required = false) Long subjectId, @RequestParam(required = false) Action action) {
        if (!UserContext.isAdmin()) return Result.error(403, "仅管理员可查看审计记录");
        String filter = """
                 FROM site_auth_event e
                 LEFT JOIN sys_user u ON e.subject_id=u.id LEFT JOIN sys_user op ON e.operator_id=op.id
                 LEFT JOIN canteen_stall prev ON e.previous_stall_id=prev.id
                 LEFT JOIN canteen_stall s ON e.stall_id=s.id WHERE 1=1
                """;
        List<Object> params = new ArrayList<>();
        if (subjectId != null) {
            filter += " AND e.subject_id=?";
            params.add(subjectId);
        }
        if (action != null) {
            filter += " AND e.action=?";
            params.add(action.name());
        }
        return page(page, size, """
                SELECT e.id, DATE_FORMAT(e.occurred_at,'%Y-%m-%d %H:%i:%s') AS occurredAt,
                       e.action,e.subject_id AS subjectId,u.username,op.username AS operatorName,
                       prev.stall_name AS previousStallName,s.stall_name AS stallName
                """, filter, "e.id DESC", params);
    }

    // Only fixed SQL fragments reach this helper. All filter values are bound parameters.
    private Result<?> page(int page, int size, String columns, String filter, String order, List<Object> params) {
        if (page < 1 || size < 1 || size > 50) return Result.error(400, "分页参数无效");
        Long total = db.queryForObject("SELECT COUNT(*) " + filter, Long.class, params.toArray());
        params.add(size);
        params.add((long) (page - 1) * size);
        return Result.success(Map.of("total", total, "records",
                db.queryForList(columns + filter + " ORDER BY " + order + " LIMIT ? OFFSET ?", params.toArray())));
    }

    public record Status(@Positive long id, @NotNull Boolean suspended, @NotNull @PositiveOrZero Long accessVersion) {}

    @RequireRole({"ADMIN"})
    @PostMapping("/status")
    @Transactional
    public Result<Void> status(@Valid @RequestBody Status request) {
        if (!UserContext.isAdmin()) return Result.error(403, "仅管理员可管理账号");
        if (db.queryForList("""
                SELECT id FROM sys_user WHERE id=? AND id>6 AND role IN ('STUDENT','STALL_STAFF') FOR UPDATE
                """, Long.class, request.id()).isEmpty()) return Result.error(400, "无法变更该账号");
        var current = accounts.lockedAccess(request.id());
        if (current.version() != request.accessVersion()) return Result.error(409, "账号权限已变化，请刷新后重试");
        if (current.suspended() != request.suspended()) {
            accounts.change(request.id(), request.suspended() ? Action.SUSPEND : Action.RESTORE, null, null);
        }
        return Result.success();
    }
}
