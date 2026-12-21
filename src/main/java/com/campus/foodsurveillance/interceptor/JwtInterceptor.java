package com.campus.foodsurveillance.interceptor;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.util.JwtUtil;
import com.campus.foodsurveillance.util.RedisUtil;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;

/**
 * JWT 身份认证拦截器（含 Redis 登出黑名单校验）
 */
@Slf4j
@Component
public class JwtInterceptor implements HandlerInterceptor {

    public static final String BLACKLIST_KEY_PREFIX = "jwt:blacklist:";
    public static final String ACCESS_VERSION = JwtInterceptor.class.getName() + ".accessVersion";

    private final JwtUtil jwtUtil;
    private final RedisUtil redisUtil;
    private final ObjectMapper objectMapper = new ObjectMapper();

    public JwtInterceptor(JwtUtil jwtUtil) {
        this(jwtUtil, null);
    }

    @Autowired
    public JwtInterceptor(JwtUtil jwtUtil, RedisUtil redisUtil) {
        this.jwtUtil = jwtUtil;
        this.redisUtil = redisUtil;
    }

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) throws Exception {
        // 放行浏览器的跨域预检请求 (CORS OPTIONS)
        if ("OPTIONS".equalsIgnoreCase(request.getMethod())) {
            return true;
        }

        // 1. 获取 Authorization 请求头
        String authHeader = request.getHeader("Authorization");
        boolean publicGetPolicy = "GET".equalsIgnoreCase(request.getMethod())
                && request.getRequestURI() != null
                && request.getRequestURI().endsWith("/ai-governance/policy");

        // 2. 检查 Header 格式规范（GET /ai-governance/policy 允许公开只读；POST 等写操作必须严格校验 JWT）
        if (authHeader == null || !authHeader.startsWith("Bearer ")) {
            if (publicGetPolicy) {
                return true;
            }
            log.warn("JWT认证失败: 缺少或格式错误的Authorization请求头, URI={}", request.getRequestURI());
            returnUnauthorized(response, "请先登录获取访问凭证");
            return false;
        }

        // 3. 截取 Token 并验证签名、有效期及 Redis 登出黑名单
        String token = authHeader.substring(7).trim();
        var claims = jwtUtil.getClaimsFromToken(token);
        if (claims == null || claims.getExpiration() == null) {
            if (publicGetPolicy) {
                return true;
            }
            log.warn("JWT认证失败: Token无效或已过期, URI={}", request.getRequestURI());
            returnUnauthorized(response, "登录已过期或凭证非法，请重新登录");
            return false;
        }
        if (redisUtil != null && Boolean.TRUE.equals(redisUtil.hasKey(BLACKLIST_KEY_PREFIX + JwtUtil.sha256Hex(token)))) {
            if (publicGetPolicy) {
                return true;
            }
            log.warn("JWT认证失败: Token已主动注销进入黑名单, URI={}", request.getRequestURI());
            returnUnauthorized(response, "当前登录凭证已注销，请重新登录");
            return false;
        }

        // 4. 解析用户ID并存入 ThreadLocal 上下文供业务使用
        // Tokens issued before account management have version zero.
        Object version = claims.getOrDefault("accessVersion", 0L);
        if (!(version instanceof Number number) || number.longValue() < 0) {
            returnUnauthorized(response, "请重新登录");
            return false;
        }
        request.setAttribute(ACCESS_VERSION, number.longValue());
        Long userId = jwtUtil.getUserIdFromToken(token);
        if (userId == null) {
            log.warn("JWT认证失败: Token载荷缺少有效userId, URI={}", request.getRequestURI());
            returnUnauthorized(response, "用户凭证解析异常，请重新登录");
            return false;
        }
        String role = jwtUtil.getRoleFromToken(token);
        Long stallId = jwtUtil.getStallIdFromToken(token);
        UserContext.setCurrentUserId(userId);
        UserContext.setCurrentUserRole(role);
        UserContext.setCurrentStallId(stallId);
        log.debug("JWT认证通过: userId={}, role={}, stallId={}, URI={}", userId, role, stallId, request.getRequestURI());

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
