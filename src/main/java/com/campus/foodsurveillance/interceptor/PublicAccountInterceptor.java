package com.campus.foodsurveillance.interceptor;

import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.mapper.UserMapper;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import lombok.RequiredArgsConstructor;
import org.springframework.web.servlet.HandlerInterceptor;

import java.io.IOException;
import java.util.Objects;
import java.util.Set;

/** Runs after JwtInterceptor on the Internet-facing instance. */
@RequiredArgsConstructor
public final class PublicAccountInterceptor implements HandlerInterceptor {
    private final UserMapper users;

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler)
            throws IOException {
        if ("OPTIONS".equals(request.getMethod())) return true;
        Long id = UserContext.getCurrentUserId();
        var account = id == null ? null : users.siteAccess(id);
        if (account == null || account.suspended()
                || (UserContext.isAdmin() && !Long.valueOf(1).equals(id)) || (id >= 2 && id <= 6)
                || !Objects.equals(request.getAttribute(JwtInterceptor.ACCESS_VERSION), account.version())
                || !Objects.equals(account.role(), UserContext.getCurrentUserRole())
                || !Objects.equals(account.stallId(), UserContext.getCurrentStallId())) {
            UserContext.clear();
            response.setStatus(401);
            response.setContentType("application/json;charset=UTF-8");
            response.getWriter().write("{\"code\":401,\"message\":\"账号权限已变化，请重新登录\"}");
            return false;
        }
        // A read-only role for these requests only. Never issue this role in a token.
        String path = request.getRequestURI().substring(request.getContextPath().length());
        if (path.startsWith("/uploads/") && !Set.of("ADMIN", "STALL_STAFF").contains(account.role())) {
            response.setStatus(403);
            response.setContentType("application/json;charset=UTF-8");
            response.getWriter().write("{\"code\":403,\"message\":\"仅店家与管理员可查看业务图片\"}");
            return false;
        }
        if (account.touchDue() && !path.equals("/auth/logout")) users.touchActivity(id, account.version());
        if ("GET".equals(request.getMethod()) && Set.of("STUDENT", "TEACHER").contains(account.role())
                && (path.startsWith("/trace/DEMO/") || path.equals("/incidents/DEMO")
                    || path.startsWith("/incidents/DEMO/"))) {
            UserContext.setCurrentUserRole("DEMO_READER");
        }
        return true;
    }
}
