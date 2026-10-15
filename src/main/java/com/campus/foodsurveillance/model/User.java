package com.campus.foodsurveillance.model;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.LocalDateTime;

/**
 * 系统用户实体 (学生、教工、档口负责人、监管管理员)
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName("sys_user")
public class User {

    @TableId(type = IdType.AUTO)
    private Long id;

    private String username;

    private String password;

    private String realName;

    /**
     * 角色: STUDENT(学生), TEACHER(教师), STALL_STAFF(档口人员), ADMIN(管理员)
     */
    private String role;

    private String email;

    private String phone;

    private String department;

    private LocalDateTime createTime;
}
