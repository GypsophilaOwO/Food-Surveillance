package com.campus.foodsurveillance.config;

import com.campus.foodsurveillance.interceptor.JwtInterceptor;
import com.campus.foodsurveillance.interceptor.LoggingInterceptor;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/**
 * Web MVC 全局配置 (注册请求日志拦截器、JWT 身份认证拦截器及放行路由白名单)
 */
@Configuration
@RequiredArgsConstructor
public class WebMvcConfig implements WebMvcConfigurer {

    private final JwtInterceptor jwtInterceptor;
    private final LoggingInterceptor loggingInterceptor;

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        // 日志拦截器（最先执行，记录所有请求，包括被 JWT 拦截的请求）
        registry.addInterceptor(loggingInterceptor)
                .order(0)
                .addPathPatterns("/**")
                .excludePathPatterns(
                        "/swagger-ui/**",
                        "/v3/api-docs/**",
                        "/swagger-ui.html"
                );

        registry.addInterceptor(jwtInterceptor)
                .order(1)
                .addPathPatterns("/**") // 默认拦截所有 API
                .excludePathPatterns(
                        // 1. 登录注册与用户公开查询
                        "/auth/login",
                        "/auth/register",
                        "/auth/user/**",
                        // 文件上传可直接通过 Swagger 调试；已上传图片通过静态资源 URL 访问
                        "/files/upload",
                        "/uploads/**",
                        // 2. 公共数据检索接口 (食品菜品、原料库、商户、预警通报、相克规则)
                        "/dish/**",
                        "/ingredient/**",
                        "/stall/**",
                        "/bulletin/**",
                        "/cross-hazard/**",
                        "/ml-inspection/**",
                        "/warning/**",
                        "/health-profile/**",
                        // 3. Swagger OpenAPI 接口文档资源
                        "/swagger-ui/**",
                        "/v3/api-docs/**",
                        "/swagger-ui.html",
                        "/error"
                );
    }
}
