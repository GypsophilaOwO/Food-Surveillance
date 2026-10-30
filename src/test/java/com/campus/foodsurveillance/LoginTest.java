package com.campus.foodsurveillance;

import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.dto.LoginDTO;
import com.campus.foodsurveillance.model.User;
import com.campus.foodsurveillance.service.UserService;
import com.campus.foodsurveillance.util.JwtUtil;
import com.campus.foodsurveillance.vo.LoginVO;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;

import static org.junit.jupiter.api.Assertions.*;

/**
 * 登录认证与 JWT 令牌颁发全链路业务测试
 * 严格按照教学规范覆盖：真实数据库用户登录、JWT Token 结构性校验、多维属性反解析、错误密码拦截及 UserContext 线程上下文
 */
@SpringBootTest
class LoginTest {

    @Autowired
    private UserService userService;

    @Autowired
    private JwtUtil jwtUtil;

    @Test
    @DisplayName("测试点1：登录成功时生成合法 Token 并封装返回 LoginVO")
    void testLoginSuccessGeneratesToken() {
        System.out.println("========== 测试点：登录成功生成 Token ==========");

        // 【步骤1】构造登录请求（数据库中已初始化的真实消费者用户 student_zhang / 123456）
        LoginDTO request = new LoginDTO();
        request.setUsername("student_zhang");
        request.setPassword("123456");
        System.out.println("【输入】username = " + request.getUsername() + "，password = " + request.getPassword());

        // 【步骤2】调用 login 业务接口，返回 LoginVO
        LoginVO loginVO = userService.login(request);
        assertNotNull(loginVO, "登录响应对象 LoginVO 不应为空");

        // 【步骤3】解析并打印 LoginVO 结构 (Token + User)
        System.out.println("---------- LoginVO 结构体现 ----------");
        System.out.println("LoginVO.token          = " + loginVO.getToken());
        System.out.println("LoginVO.user.id        = " + loginVO.getUser().getId());
        System.out.println("LoginVO.user.username  = " + loginVO.getUser().getUsername());
        System.out.println("LoginVO.user.realName  = " + loginVO.getUser().getRealName());
        System.out.println("LoginVO.user.role      = " + loginVO.getUser().getRole());
        System.out.println("LoginVO.user.email     = " + loginVO.getUser().getEmail());
        System.out.println("LoginVO.user.phone     = " + loginVO.getUser().getPhone());
        System.out.println("--------------------------------------");

        // 【步骤4】断言 Token 不为空且为有效字符串
        String token = loginVO.getToken();
        assertNotNull(token, "Token 不应为 null");
        assertFalse(token.isEmpty(), "Token 字符串不应为空");
        System.out.println("【断言】Token 不为空 → ✅ 通过");

        // 【步骤5】断言返回的用户身份正确
        assertEquals("student_zhang", loginVO.getUser().getUsername());
        System.out.println("【断言】user.username == student_zhang → ✅ 通过");

        // 【步骤6】断言 Token 签名合法且能逆向解析出正确的 userId
        boolean valid = jwtUtil.validateToken(token);
        Long userId = jwtUtil.getUserIdFromToken(token);
        String username = jwtUtil.getUsernameFromToken(token);
        String role = jwtUtil.getRoleFromToken(token);

        System.out.println("【验证 Token 验签合法】" + (valid ? "✅ 通过" : "❌ 失败"));
        System.out.println("【解析 userId】" + userId + "，期望 " + loginVO.getUser().getId() + " → "
                + (loginVO.getUser().getId().equals(userId) ? "✅ 通过" : "❌ 失败"));
        System.out.println("【解析 username】" + username);
        System.out.println("【解析 role】" + role);

        assertTrue(valid, "生成的 Token 必须验签合法");
        assertEquals(loginVO.getUser().getId(), userId, "Token 解析出的 userId 必须与数据库实际 ID 一致");
        assertEquals("student_zhang", username);
        assertEquals("STUDENT", role);

        System.out.println("========== 测试完成：登录成功并正确生成与解析 Token ✅ ==========");
    }

    @Test
    @DisplayName("测试点2：密码错误时拒绝登录，不颁发 Token")
    void testLoginFailWrongPassword() {
        System.out.println("========== 测试点：密码错误登录失败 ==========");

        // 【步骤1】构造错误密码的登录请求
        LoginDTO request = new LoginDTO();
        request.setUsername("student_zhang");
        request.setPassword("wrongPassword999");
        System.out.println("【输入】username = " + request.getUsername() + "，password = " + request.getPassword());

        // 【步骤2】调用 login 接口，预期抛出密码错误异常
        RuntimeException exception = assertThrows(RuntimeException.class, () -> {
            userService.login(request);
        });

        System.out.println("【捕获异常信息】" + exception.getMessage());
        assertTrue(exception.getMessage().contains("用户名或密码错误") || exception.getMessage().contains("密码错误"),
                "应提示用户名或密码错误");

        System.out.println("========== 测试完成：密码错误时坚决拒绝登录并阻止 Token 签发 ✅ ==========");
    }

    @Test
    @DisplayName("测试点3：完整模拟基于 UserContext 的用户信息提取与清理流转")
    void testUserContextFlow() {
        System.out.println("========== 测试点：UserContext 线程上下文流转测试 ==========");

        Long mockUserId = 2L;
        // 模拟拦截器存入上下文
        UserContext.setCurrentUserId(mockUserId);
        assertEquals(mockUserId, UserContext.getCurrentUserId());
        System.out.println("【步骤1】线程上下文绑定用户ID: " + UserContext.getCurrentUserId() + " → ✅ 成功");

        // 模拟 Service 获取当前用户资料
        User user = userService.getUserInfo(UserContext.getCurrentUserId());
        assertNotNull(user);
        assertNull(user.getPassword(), "密码必须已安全脱敏");
        System.out.println("【步骤2】通过上下文成功查询用户真实姓名: " + user.getRealName() + " → ✅ 成功");

        // 模拟拦截器请求完成后清理 ThreadLocal
        UserContext.clear();
        assertNull(UserContext.getCurrentUserId(), "上下文清理后必须为 null");
        System.out.println("【步骤3】线程上下文安全清理 (防止内存泄露) → ✅ 成功");

        System.out.println("========== 测试完成：UserContext 全生命周期流转正常 ✅ ==========");
    }
}
