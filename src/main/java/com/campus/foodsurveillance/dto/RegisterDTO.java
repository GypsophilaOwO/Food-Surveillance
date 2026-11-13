package com.campus.foodsurveillance.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import lombok.Data;

@Data
@Schema(description = "新用户注册请求参数")
public class RegisterDTO {

    @Schema(description = "登录账号", example = "user_zhao", requiredMode = Schema.RequiredMode.REQUIRED)
    @NotBlank(message = "用户名不能为空")
    @Size(min = 3, max = 50, message = "用户名长度必须在3-50之间")
    private String username;

    @Schema(description = "登录密码", example = "123456", requiredMode = Schema.RequiredMode.REQUIRED)
    @NotBlank(message = "密码不能为空")
    @Size(min = 6, max = 100, message = "密码长度必须在6-100之间")
    private String password;

    @Schema(description = "真实姓名", example = "赵先生")
    @Size(max = 50, message = "真实姓名长度不能超过50")
    private String realName;

    @Schema(description = "注册接口不接受客户端指定角色，新注册账号固定为 STUDENT", example = "STUDENT")
    private String role;

    @Schema(description = "电子邮箱", example = "zhao@consumer.com")
    @Email(message = "邮箱格式不正确")
    @Size(max = 100, message = "邮箱长度不能超过100")
    private String email;

    @Schema(description = "联系手机号码", example = "13900000008")
    @Pattern(regexp = "^$|^1[3-9]\\d{9}$", message = "手机号格式不正确")
    private String phone;

    @Schema(description = "所属部门/单位/机构", example = "技术研发中心")
    @Size(max = 100, message = "所属部门长度不能超过100")
    private String department;
}
