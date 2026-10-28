package com.campus.foodsurveillance.controller;

import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.dto.LoginDTO;
import com.campus.foodsurveillance.dto.RegisterDTO;
import com.campus.foodsurveillance.model.User;
import com.campus.foodsurveillance.service.UserService;
import com.campus.foodsurveillance.util.JwtUtil;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

/**
 * 用户认证与权限管理接口
 */
@Tag(name = "1. 用户认证与权限管理", description = "用户注册、登录认证、个人资料查询接口")
@RestController
@RequestMapping("/auth")
@RequiredArgsConstructor
public class AuthController {

    private final UserService userService;
    private final JwtUtil jwtUtil;

    @Operation(summary = "用户注册", description = "新消费者或商户人员注册开户，密码采用 BCrypt 强哈希加密存储")
    @PostMapping("/register")
    public Result<User> register(@RequestBody RegisterDTO dto) {
        try {
            User user = userService.register(dto);
            user.setPassword(null); // 脱敏
            return Result.success("注册成功", user);
        } catch (Exception e) {
            return Result.error(e.getMessage());
        }
    }

    @Operation(summary = "用户登录认证与颁发Token", description = "基于账号与密码进行身份认证，认证成功颁发 JWT 访问令牌并返回用户信息与角色")
    @PostMapping("/login")
    public Result<User> login(@RequestBody LoginDTO dto) {
        try {
            User user = userService.login(dto);
            user.setPassword(null); // 脱敏
            // 签发基于 JJWT 0.12.3 的 HMAC-SHA256 访问令牌
            String token = jwtUtil.generateToken(user.getId(), user.getUsername(), user.getRole());
            user.setToken(token);
            return Result.success("登录成功", user);
        } catch (Exception e) {
            return Result.error(401, e.getMessage());
        }
    }

    @Operation(summary = "查询用户详情", description = "根据用户ID获取用户基本信息、联系电话与所属单位")
    @GetMapping("/user/{id}")
    public Result<User> getUserInfo(@Parameter(description = "用户主键ID", required = true) @PathVariable Long id) {
        User user = userService.getById(id);
        if (user == null) {
            return Result.error("用户不存在");
        }
        user.setPassword(null);
        return Result.success(user);
    }
}
