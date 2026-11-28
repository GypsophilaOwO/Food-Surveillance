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
                        .title("基于成分交叉检测的食品安全隐患识别与个性化预警系统 (FoodSurveillance) API 接口文档")
                        .description("《Web架构技术》高阶三级项目 - 涵盖用户认证、个性化健康档案、餐饮商户监管、食品成分特征库、成分交叉毒理冲突检测、消费者四级红绿灯预警、PyTorch 多模态深度学习智能排查及风险通告全链路")
                        .version("1.0.0")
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
