package com.campus.foodsurveillance.controller;

import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.dto.LoginDTO;
import com.campus.foodsurveillance.dto.RegisterDTO;
import com.campus.foodsurveillance.model.User;
import com.campus.foodsurveillance.service.UserService;
import com.campus.foodsurveillance.vo.LoginVO;
import com.campus.foodsurveillance.vo.RegisterVO;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

/**
 * 用户认证与权限管理接口
 */
@Tag(name = "1. 用户认证与权限管理", description = "用户注册、登录认证、JWT Token 颁发、当前受保护用户信息查询接口")
@RestController
@RequestMapping("/auth")
@RequiredArgsConstructor
public class AuthController {

    private final UserService userService;

    @Operation(summary = "用户注册", description = "新消费者或商户人员注册开户，密码采用 BCrypt 强哈希加密存储")
    @PostMapping("/register")
    public Result<RegisterVO> register(@Valid @RequestBody RegisterDTO dto, jakarta.servlet.http.HttpServletResponse response) {
        response.setHeader("Cache-Control", "no-store");
        try {
            return Result.success("注册成功", userService.register(dto));
        } catch (IllegalArgumentException invalid) {
            throw invalid; // 与 @Valid 的输入错误统一由全局处理器返回 HTTP 400。
        } catch (org.springframework.dao.DuplicateKeyException duplicate) {
            throw new IllegalArgumentException("注册未完成，请检查信息或更换用户名");
        } catch (DataAccessException unavailable) {
            throw unavailable;
        } catch (Exception e) {
            throw new IllegalStateException("暂时无法完成注册，请稍后重试");
        }
    }

    @Operation(summary = "用户登录认证与颁发Token", description = "基于账号与密码进行身份认证，认证成功颁发 JWT 访问令牌并返回 LoginVO(token + user)")
    @PostMapping("/login")
    public Result<LoginVO> login(@Valid @RequestBody LoginDTO dto) {
        try {
            LoginVO vo = userService.login(dto);
            return Result.success("登录成功", vo);
        } catch (DataAccessException unavailable) {
            throw unavailable;
        } catch (Exception e) {
            return Result.error(401, "请核对账号和密码。新用户请先完成注册，连续失败请等 5 分钟再试。");
        }
    }

    @ExceptionHandler(DataAccessException.class)
    @ResponseStatus(HttpStatus.SERVICE_UNAVAILABLE)
    public Result<Void> unavailable() {
        return Result.error(503, "暂时无法核实账号状态，请稍后重试");
    }

    @Operation(summary = "获取当前登录用户信息", description = "【需JWT认证】通过请求头 Authorization: Bearer <Token> 自动解析 UserContext 并获取当前用户个人资料")
    @GetMapping("/info")
    public Result<User> getCurrentUserInfo() {
        Long userId = UserContext.getCurrentUserId();
        if (userId == null) {
            return Result.error(401, "请先登录获取访问凭证");
        }
        User user = userService.getUserInfo(userId);
        if (user == null) {
            return Result.error(404, "用户不存在");
        }
        return Result.success(user);
    }

    @Operation(summary = "主动退出登录并注销 Token", description = "【需JWT认证】将当前 Bearer Token 纳入 Redis 短期黑名单，立即失效")
    @PostMapping("/logout")
    public Result<Void> logout(@RequestHeader(value = "Authorization", required = false) String authHeader) {
        if (authHeader != null && authHeader.startsWith("Bearer ")) {
            userService.logout(authHeader.substring(7).trim());
        }
        return Result.success("已安全退出登录", null);
    }

    @Operation(summary = "根据ID查询用户详情", description = "仅限本人或 ADMIN 管理员查询用户资料")
    @GetMapping("/user/{id}")
    public Result<User> getUserInfo(@Parameter(description = "用户主键ID", required = true) @PathVariable Long id) {
        if (!UserContext.isSelfOrAdmin(id)) {
            return Result.error(403, "仅限查询本人账号资料或管理员权限访问");
        }
        User user = userService.getById(id);
        if (user == null) {
            return Result.error("用户不存在");
        }
        user.setPassword(null);
        return Result.success(user);
    }
}
