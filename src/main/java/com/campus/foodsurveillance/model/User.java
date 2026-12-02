package com.campus.foodsurveillance.model;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import io.swagger.v3.oas.annotations.media.Schema;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.LocalDateTime;

/**
 * 系统用户实体 (消费者、商户负责人、质量监管管理员)
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName("sys_user")
@Schema(description = "系统用户信息")
public class User {

    @Schema(description = "用户唯一主键ID", example = "1")
    @TableId(type = IdType.AUTO)
    private Long id;

    @Schema(description = "用户登录账号", example = "admin")
    private String username;

    @Schema(description = "加密登录密码 (接口返回时脱敏置空)")
    private String password;

    @Schema(description = "真实姓名", example = "张先生")
    private String realName;

    @Schema(description = "系统角色 (ADMIN:管理员, STUDENT:消费者, STALL_STAFF:商户人员)", example = "ADMIN")
    private String role;

    @Schema(description = "电子邮箱", example = "admin@foodsec.com")
    private String email;

    @Schema(description = "联系手机电话", example = "13900000001")
    private String phone;

    @Schema(description = "所属机构/部门/地址", example = "食品质量监管部")
    private String department;

    @Schema(description = "绑定负责的餐饮档口ID (仅 STALL_STAFF 商户角色绑定，用于多租户数据权限隔离)", example = "1")
    private Long stallId;

    @Schema(description = "注册创建时间")
    private LocalDateTime createTime;

    @TableField(exist = false)
    @Schema(description = "JWT 身份认证令牌 (登录认证成功后颁发)")
    private String token;
}
