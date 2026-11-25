package com.campus.foodsurveillance.aspect;

import com.campus.foodsurveillance.annotation.RequireRole;
import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.context.UserContext;
import lombok.extern.slf4j.Slf4j;
import org.aspectj.lang.ProceedingJoinPoint;
import org.aspectj.lang.annotation.Around;
import org.aspectj.lang.annotation.Aspect;
import org.springframework.stereotype.Component;

import java.util.Arrays;

/** Enforces @RequireRole before a controller method runs. */
@Slf4j
@Aspect
@Component
public class RolePermissionAspect {

    @Around("@annotation(requireRole)")
    public Object checkRole(ProceedingJoinPoint joinPoint, RequireRole requireRole) throws Throwable {
        String currentRole = UserContext.getCurrentUserRole();
        boolean allowed = currentRole != null
                && Arrays.stream(requireRole.value()).anyMatch(role -> role.equalsIgnoreCase(currentRole));
        if (!allowed) {
            log.error("权限校验失败: userId={}, currentRole={}, requiredRoles={}, method={}",
                    UserContext.getCurrentUserId(),
                    currentRole,
                    Arrays.toString(requireRole.value()),
                    joinPoint.getSignature().toShortString());
            return Result.error(403, "当前角色无权执行此操作");
        }
        log.debug("权限校验通过: userId={}, role={}, method={}",
                UserContext.getCurrentUserId(),
                currentRole,
                joinPoint.getSignature().toShortString());
        return joinPoint.proceed();
    }
}
