package com.campus.foodsurveillance.vo;

import com.campus.foodsurveillance.model.User;
import io.swagger.v3.oas.annotations.media.Schema;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * 登录认证响应 VO
 * 将生成的 JWT 访问令牌与脱敏后的用户信息统一聚合回传给客户端
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@Schema(description = "用户登录成功响应结果 (包含 JWT 访问令牌与用户信息)")
public class LoginVO {

    @Schema(description = "JWT 身份认证令牌 (后续受保护请求需放入 Header: Authorization: Bearer <Token>)", example = "eyJhbGciOiJIUzUxMiJ9...")
    private String token;

    @Schema(description = "登录成功的用户信息 (已脱敏)")
    private User user;
}
