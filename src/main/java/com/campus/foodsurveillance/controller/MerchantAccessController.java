package com.campus.foodsurveillance.controller;

import com.campus.foodsurveillance.annotation.OwnerChange;

import com.campus.foodsurveillance.annotation.RequireRole;
import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.service.SiteAccounts;
import com.campus.foodsurveillance.service.SiteAccounts.Action;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.PositiveOrZero;
import jakarta.validation.constraints.Size;
import lombok.RequiredArgsConstructor;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Objects;

/** Only the administrator can assign a registered account to a store. No role input. */
@RestController
@ConditionalOnProperty(name = "food.public-site", havingValue = "true")
@RequiredArgsConstructor
@RequestMapping("/auth/merchant")
public class MerchantAccessController {
    private final JdbcTemplate database;
    private final SiteAccounts siteAccounts;

    public record Lookup(@NotBlank @Size(max=50) String username) {}
    public record Account(long id, String username, Long stallId, long accessVersion) {}
    public record Assignment(@Positive long id, @NotBlank @Size(max=50) String username,
                             @Positive Long previousStallId, @Positive Long stallId,
                             @NotNull @PositiveOrZero Long accessVersion) {}

    private List<Account> find(String username, boolean lock) {
        return database.query("""
                SELECT u.id,u.username,u.stall_id,IFNULL(a.access_version,0) AS access_version
                  FROM sys_user u LEFT JOIN site_account_state a ON a.user_id=u.id
                 WHERE u.username=? AND u.id>6 AND u.role IN ('STUDENT','STALL_STAFF')
                """ + (lock ? " FOR UPDATE" : ""),
                (row, i) -> new Account(row.getLong("id"), row.getString("username"),
                        row.getObject("stall_id", Long.class), row.getLong("access_version")), username.trim());
    }

    @RequireRole({"ADMIN"})
    @PostMapping("/lookup")
    public Result<Account> lookup(@Valid @RequestBody Lookup request) {
        if (!UserContext.isAdmin()) return Result.error(403, "仅管理员可查询门店账号");
        var found = find(request.username(), false);
        return found.size() == 1 ? Result.success(found.get(0)) : Result.error(404, "没有找到可绑定的注册账号");
    }

    @RequireRole({"ADMIN"})
    @Transactional
    @PostMapping("/assign")
    @OwnerChange(OwnerChange.Kind.ASSIGN_STALL)
    public Result<Account> assign(@Valid @RequestBody Assignment request) {
        if (!UserContext.isAdmin()) return Result.error(403, "仅管理员可管理门店账号");
        var found = find(request.username(), true);
        if (found.size() != 1 || found.get(0).id() != request.id()
                || !Objects.equals(request.previousStallId(), found.get(0).stallId())) {
            return Result.error(409, "账号绑定已变化，请重新查询");
        }
        Long stall = request.stallId();
        var access = siteAccounts.lockedAccess(request.id());
        if (access.suspended()) return Result.error(409, "请先恢复该账号");
        if (access.version() != request.accessVersion()) return Result.error(409, "账号权限已变化，请重新查询");
        if (Objects.equals(request.previousStallId(), stall)) return Result.success(found.get(0));
        if (stall != null && database.queryForList(
                "SELECT id FROM canteen_stall WHERE id=? FOR UPDATE", Long.class, stall).isEmpty()) {
            return Result.error(400, "门店不存在");
        }
        database.update("UPDATE sys_user SET role=?, stall_id=? WHERE id=?",
                stall == null ? "STUDENT" : "STALL_STAFF", stall, request.id());
        siteAccounts.change(request.id(), stall == null ? Action.UNASSIGN : Action.ASSIGN,
                request.previousStallId(), stall);
        return Result.success(new Account(request.id(), found.get(0).username(), stall, access.version() + 1));
    }
}
