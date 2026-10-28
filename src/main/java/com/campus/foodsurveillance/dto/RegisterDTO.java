package com.campus.foodsurveillance.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import lombok.Data;

@Data
@Schema(description = "新用户注册请求参数")
public class RegisterDTO {

    @Schema(description = "登录账号", example = "user_zhao", requiredMode = Schema.RequiredMode.REQUIRED)
    private String username;

    @Schema(description = "登录密码", example = "123456", requiredMode = Schema.RequiredMode.REQUIRED)
    private String password;

    @Schema(description = "真实姓名", example = "赵先生")
    private String realName;

    @Schema(description = "角色身份 (STUDENT:消费者, STALL_STAFF:商户, ADMIN:管理员)", example = "STUDENT")
    private String role;

    @Schema(description = "电子邮箱", example = "zhao@consumer.com")
    private String email;

    @Schema(description = "联系手机号码", example = "13900000008")
    private String phone;

    @Schema(description = "所属部门/单位/机构", example = "技术研发中心")
    private String department;
}
