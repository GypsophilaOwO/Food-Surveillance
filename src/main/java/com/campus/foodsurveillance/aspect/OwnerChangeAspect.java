package com.campus.foodsurveillance.aspect;

import com.campus.foodsurveillance.annotation.OwnerChange;
import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.interceptor.JwtInterceptor;
import com.campus.foodsurveillance.service.ChangeJournal;
import com.campus.foodsurveillance.service.SiteAccounts;
import com.campus.foodsurveillance.service.DevicePasskeys;
import com.campus.foodsurveillance.service.OwnerDevices;
import com.campus.foodsurveillance.util.JwtUtil;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.ServletResponse;
import java.util.Arrays;
import java.util.Base64;
import java.util.Map;
import org.springframework.dao.DataAccessException;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.aspectj.lang.ProceedingJoinPoint;
import org.aspectj.lang.annotation.Around;
import org.aspectj.lang.annotation.Aspect;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;

/** Authentication runs before the business transaction. A rejected command must have no side effects. */
@Aspect
@Order(10)
@Component
@ConditionalOnProperty(name="food.public-site", havingValue="true")
@RequiredArgsConstructor
public class OwnerChangeAspect {
    private final HttpServletRequest request;
    private final SiteAccounts accounts;
    private final OwnerDevices devices;
    private final DevicePasskeys web;
    private final ObjectMapper json;
    private final ChangeJournal journal;

    @Around("@annotation(change)")
    public Object requireConfirmation(ProceedingJoinPoint call, OwnerChange change) throws Throwable {
        // Existing @RequireRole and store guards remain mandatory for staff on shared endpoints.
        if (!UserContext.isAdmin()) return call.proceed();
        Object version = request.getAttribute(JwtInterceptor.ACCESS_VERSION);
        if (!Long.valueOf(1).equals(UserContext.getCurrentUserId()) || !(version instanceof Long revision))
            return Result.error(401, "站主身份已失效");
        if (change.value() == OwnerChange.Kind.BATCH
                && call.getArgs()[0] instanceof com.campus.foodsurveillance.dto.BatchRiskScanDTO batch
                && !Boolean.TRUE.equals(batch.getAutoCreateWorkOrders())) return call.proceed();
        // Bind the challenge to this session and the resolved business arguments including any idempotency key.
        var args = Arrays.stream(call.getArgs()).filter(arg -> !(arg instanceof ServletResponse)).toArray();
        String binding = JwtUtil.sha256Hex(json.writeValueAsString(new Object[] {
                request.getHeader("Authorization"), change.value(), request.getMethod(), request.getRequestURI(),
                request.getQueryString(), args }));
        String confirmation = request.getHeader("X-Owner-Confirmation");
        try {
            web.checkOrigin(request.getHeader("Origin"));
            if (confirmation == null) {
                return new Result<>(428, "请使用站主通行密钥确认", Map.of(
                        "operation",change.value().name(), "challenge",devices.confirmRequest(binding,revision)));
            }
            var proof = json.readValue(Base64.getUrlDecoder().decode(confirmation),DevicePasskeys.Proof.class);
            devices.confirm(proof,binding,revision);
        } catch (DataAccessException unavailable) {
            return Result.error(503, "暂时无法核验站主身份，操作未执行");
        } catch (Exception rejected) {
            accounts.record(SiteAccounts.Action.CONFIRM_FAILED,1L);
            return Result.error(403, "站主通行密钥确认失败，操作未执行");
        }
        // Inference stays outside transactions. Batch/import commands commit each item independently.
        return switch (change.value()) {
            case INSPECT, WORK_ORDER, BATCH, DISH_IMPORT, DISH_CREATE -> call.proceed();
            default -> journal.execute(call, change.value(), revision);
        };
    }
}
