package com.campus.foodsurveillance.config;

import com.campus.foodsurveillance.interceptor.JwtInterceptor;
import com.campus.foodsurveillance.interceptor.LoggingInterceptor;
import com.campus.foodsurveillance.interceptor.PublicAccountInterceptor;
import com.campus.foodsurveillance.mapper.UserMapper;
import org.springframework.beans.factory.annotation.Value;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/**
 * Web MVC 全局配置 (请求日志拦截、收敛后的 JWT 白名单与鉴权边界)
 */
@Configuration
@RequiredArgsConstructor
public class WebMvcConfig implements WebMvcConfigurer {

    private final JwtInterceptor jwtInterceptor;
    private final LoggingInterceptor loggingInterceptor;
    private final UserMapper users;
    @Value("${food.public-site:false}")
    private boolean publicSite;

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        if (publicSite) {
            String[] anonymous = {"/auth/passkey/start", "/auth/passkey/enroll", "/auth/passkey/prove",
                    "/auth/passkey/finish", "/auth/password/reset", "/ready", "/auth/login", "/auth/register", "/ml-inspection/dl-health",
                    "/ml-inspection/overview-stats", "/cross-hazard/knowledge-summary", "/bulletin/active"};
            registry.addInterceptor(jwtInterceptor).order(0).addPathPatterns("/**").excludePathPatterns(anonymous);
            registry.addInterceptor(new PublicAccountInterceptor(users)).order(1)
                    .addPathPatterns("/**").excludePathPatterns(anonymous);
            return;
        }
        registry.addInterceptor(loggingInterceptor)
                .order(0)
                .addPathPatterns("/**")
                .excludePathPatterns(
                        "/ready",
                        "/swagger-ui/**",
                        "/v3/api-docs/**",
                        "/swagger-ui.html"
                );

        registry.addInterceptor(jwtInterceptor)
                .order(1)
                .addPathPatterns("/**")
                .excludePathPatterns(
                        // 1. 登录注册与静态上传文件访问
                        "/ready",
                        "/auth/login",
                        "/auth/register",
                        "/uploads/**",
                        // 2. 公开只读食安目录与模型运行监控指标（写操作/个人敏感档案/OCR均须携带JWT）
                        "/dish/list",
                        "/dish/page",
                        "/dish/detail-list",
                        "/dish/detail-page",
                        "/stall/list",
                        "/ingredient/list",
                        "/ingredient/page",
                        "/bulletin/active",
                        "/cross-hazard/rules",
                        "/cross-hazard/knowledge-summary",
                        "/cross-hazard/additives",
                        "/cross-hazard/drug-conflicts",
                        "/cross-hazard/hazard-guides",
                        "/cross-hazard/hazard-guides/match",
                        "/cross-hazard/drug-catalog",
                        "/health-profile/disease-catalog",
                        "/ml-inspection/model-metrics",
                        "/ml-inspection/dl-health",
                        "/ml-inspection/overview-stats",
                        "/ml-inspection/detail-list",
                        "/ml-inspection/detail-page",
                        "/ml-inspection/pending-list",
                        "/ai-governance/analytics",
                        "/search/suggest",
                        // 3. OpenAPI / 错误页
                        "/swagger-ui/**",
                        "/v3/api-docs/**",
                        "/swagger-ui.html",
                        "/error"
                );
    }
}
