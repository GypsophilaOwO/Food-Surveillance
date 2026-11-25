package com.campus.foodsurveillance.interceptor;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.util.JwtUtil;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;

/**
 * JWT 身份认证拦截器
 * 拦截发往受保护资源的 HTTP 请求，从 Authorization 请求头提取 Bearer Token，
 * 严格验签其合法性与有效期，并在验证通过后将用户ID写入 UserContext 线程上下文。
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class JwtInterceptor implements HandlerInterceptor {

    private final JwtUtil jwtUtil;
    private final ObjectMapper objectMapper = new ObjectMapper();

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) throws Exception {
        // 放行浏览器的跨域预检请求 (CORS OPTIONS)
        if ("OPTIONS".equalsIgnoreCase(request.getMethod())) {
            return true;
        }

        // 1. 获取 Authorization 请求头
        String authHeader = request.getHeader("Authorization");

        // 2. 检查 Header 格式规范
        if (authHeader == null || !authHeader.startsWith("Bearer ")) {
            log.warn("JWT认证失败: 缺少或格式错误的Authorization请求头, URI={}", request.getRequestURI());
            returnUnauthorized(response, "请先登录获取访问凭证");
            return false;
        }

        // 3. 截取 Token 并验证签名与有效期
        String token = authHeader.substring(7).trim();
        if (!jwtUtil.validateToken(token)) {
            log.warn("JWT认证失败: Token无效或已过期, URI={}", request.getRequestURI());
            returnUnauthorized(response, "登录已过期或凭证非法，请重新登录");
            return false;
        }

        // 4. 解析用户ID并存入 ThreadLocal 上下文供业务使用
        Long userId = jwtUtil.getUserIdFromToken(token);
        if (userId == null) {
            log.warn("JWT认证失败: Token载荷缺少有效userId, URI={}", request.getRequestURI());
            returnUnauthorized(response, "用户凭证解析异常，请重新登录");
            return false;
        }
        String role = jwtUtil.getRoleFromToken(token);
        UserContext.setCurrentUserId(userId);
        UserContext.setCurrentUserRole(role);
        log.debug("JWT认证通过: userId={}, role={}, URI={}", userId, role, request.getRequestURI());

        return true;
    }

    @Override
    public void afterCompletion(HttpServletRequest request, HttpServletResponse response, Object handler, Exception ex) {
        // 请求处理完毕后务必清理 ThreadLocal，防止线程池线程复用产生内存泄露或数据交叉
        UserContext.clear();
    }

    private void returnUnauthorized(HttpServletResponse response, String message) throws Exception {
        response.setStatus(401);
        response.setContentType("application/json;charset=UTF-8");
        response.getWriter().write(objectMapper.writeValueAsString(Result.error(401, message)));
    }
}
