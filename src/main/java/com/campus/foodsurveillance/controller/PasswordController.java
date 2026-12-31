package com.campus.foodsurveillance.controller;

import com.campus.foodsurveillance.annotation.OwnerChange;
import com.campus.foodsurveillance.annotation.RequireRole;
import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.interceptor.JwtInterceptor;
import com.campus.foodsurveillance.service.AccountPasswords;
import com.campus.foodsurveillance.service.AccountPasswords.Receipt;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.dao.DataAccessException;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.*;

@RestController
@RequiredArgsConstructor
@ConditionalOnProperty(name = "food.public-site", havingValue = "true")
public class PasswordController {
    private final AccountPasswords passwords;
    private final HttpServletRequest request;

    public record Change(String currentPassword, String newPassword) {
        @Override public String toString() { return "Change[redacted]"; }
    }

    public record Reset(String username, String recoveryCode, String newPassword) {
        @Override public String toString() { return "Reset[redacted]"; }
    }

    @RequireRole({"STUDENT", "TEACHER", "STALL_STAFF"})
    @PostMapping("/auth/password/change")
    public Result<Receipt> change(@RequestBody Change input) {
        return manage(input, true);
    }

    @RequireRole({"STUDENT", "TEACHER", "STALL_STAFF"})
    @PostMapping("/auth/password/recovery-code")
    public Result<Receipt> generate(@RequestBody Change input) {
        return manage(input, false);
    }

    private Result<Receipt> manage(Change input, boolean change) {
        if (UserContext.isAdmin()) return Result.error(403, "站主请使用通行密钥");
        Object version = request.getAttribute(JwtInterceptor.ACCESS_VERSION);
        return passwords.manage(UserContext.getCurrentUserId(), version instanceof Long v ? v : null,
                input.currentPassword(), input.newPassword(), change);
    }

    @PostMapping("/auth/password/reset")
    public Result<Receipt> reset(@RequestBody Reset input) {
        return passwords.reset(input.username(), input.recoveryCode(), input.newPassword());
    }

    @PostMapping("/admin/site/recovery")
    @RequireRole("ADMIN")
    @OwnerChange(OwnerChange.Kind.RECOVERY_ASSIST)
    public Result<Receipt> assist(@Valid @RequestBody SiteAdminController.Kick input) {
        return passwords.assist(input.id(), input.accessVersion());
    }

    @ExceptionHandler(DataAccessException.class)
    public Result<Void> unavailable() {
        return Result.error(503, "密码服务暂不可用，请稍后重试");
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    public Result<Void> malformed() {
        return Result.error(400, "请检查输入格式");
    }
}
