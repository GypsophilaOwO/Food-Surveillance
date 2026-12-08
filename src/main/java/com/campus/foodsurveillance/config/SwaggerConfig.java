package com.campus.foodsurveillance.config;

import io.swagger.v3.oas.models.Components;
import io.swagger.v3.oas.models.OpenAPI;
import io.swagger.v3.oas.models.info.Contact;
import io.swagger.v3.oas.models.info.Info;
import io.swagger.v3.oas.models.info.License;
import io.swagger.v3.oas.models.security.SecurityRequirement;
import io.swagger.v3.oas.models.security.SecurityScheme;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * Swagger (SpringDoc OpenAPI 3.0) 接口文档配置类
 * 提供可视化交互式接口调试、在线测试界面与全局 JWT Bearer 身份认证支持
 */
@Configuration
public class SwaggerConfig {

    @Bean
    public OpenAPI openAPI() {
        return new OpenAPI()
                .info(new Info()
                        .title("FoodSurveillance · 食安智能溯源与 AI 预警平台 API 接口文档")
                        .description("全链路食品安全智能监管与个性化膳食避雷接口：涵盖用户认证与 RBAC/IDOR 防护、同账号多成员健康档案与 ICD-10 慢病目录、222 条规范成分特征库、240 道全息菜品配方与营养溯源、428 条多维权威毒理/药食/后厨 CCP 知识库、包装配料表 OCR 三库联动与个人避雷、餐盘四级红绿灯预警、档口巡检四态闭环及卫生评分动态联动、AI 风控策略热治理。")
                        .version("2.0.0")
                        .contact(new Contact()
                                .name("食品安全质量监管研发组")
                                .email("foodsec@surveillance.gov.cn")
                        )
                        .license(new License().name("Apache 2.0").url("https://springdoc.org"))
                )
                // 集成 JWT Bearer Token 认证支持，Swagger UI 页面右上角将呈现 Authorize 授权调试锁按钮
                .addSecurityItem(new SecurityRequirement().addList("Bearer Token"))
                .components(new Components()
                        .addSecuritySchemes("Bearer Token",
                                new SecurityScheme()
                                        .name("Authorization")
                                        .type(SecurityScheme.Type.HTTP)
                                        .scheme("bearer")
                                        .bearerFormat("JWT")
                                        .description("请输入登录接口获取到的 JWT Token（直接粘贴即可，自动附加 Bearer 前缀）")
                        )
                );
    }
}
