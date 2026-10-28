package com.campus.foodsurveillance;

import com.campus.foodsurveillance.util.JwtUtil;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;

import java.util.Base64;

import static org.junit.jupiter.api.Assertions.*;

/**
 * JWT 工具类集成单元测试
 * 严格覆盖 JJWT 0.12.3 规范下的 Token 签发、验签、Base64 解码、载荷反解析及异常防护
 */
@SpringBootTest
class JwtUtilTest {

    @Autowired
    private JwtUtil jwtUtil;

    @Test
    @DisplayName("测试点1：生成 Token 不为空且结构合法")
    void testGenerateToken() {
        System.out.println("========== 测试点1：生成 Token ==========");
        System.out.println("【输入】userId = 1");

        String token = jwtUtil.generateToken(1L);

        assertNotNull(token, "Token 不应为空");
        assertFalse(token.isEmpty(), "Token 字符串不应为空");

        String[] parts = token.split("\\.");
        assertEquals(3, parts.length, "JWT 标准结构必须包含 Header.Payload.Signature 三段");

        String header = new String(Base64.getUrlDecoder().decode(parts[0]));
        String payload = new String(Base64.getUrlDecoder().decode(parts[1]));

        System.out.println("【生成结果】Token = " + token);
        System.out.println("【Header  解码】" + header);
        System.out.println("【Payload 解码】" + payload);
        System.out.println("【Signature】" + parts[2]);
        System.out.println("【断言】Token 不为空且包含标准三段结构 → ✅ 通过");
    }

    @Test
    @DisplayName("测试点2：合法 Token 签名与未过期验证通过")
    void testValidateToken_valid() {
        System.out.println("========== 测试点2：合法 Token 验证 ==========");
        System.out.println("【步骤1】用 userId=1 生成合法 Token");
        String token = jwtUtil.generateToken(1L);
        System.out.println("【Token】" + token);

        System.out.println("【步骤2】用同一密钥计算 HMAC-SHA 签名，并校验 exp 过期时间");
        boolean result = jwtUtil.validateToken(token);

        System.out.println("【步骤3】签名一致 + 未过期 → 验证" + (result ? "✅ 通过" : "❌ 失败"));
        System.out.println("【返回值】" + result);
        assertTrue(result, "合法的 Token 必须验证通过");
    }

    @Test
    @DisplayName("测试点3：非法或篡改 Token 验证失败")
    void testValidateToken_invalid() {
        System.out.println("========== 测试点3：非法 Token 验证 ==========");
        String fakeToken = "this.is.fake.tampered.token";
        System.out.println("【输入】伪造 Token = " + fakeToken);
        System.out.println("【步骤1】解析非法签名，底层抛出 JwtException");
        System.out.println("【步骤2】catch 捕获异常，安全返回 false");

        boolean result = jwtUtil.validateToken(fakeToken);

        System.out.println("【返回值】" + result + " → " + (!result ? "✅ 通过（非法 Token 被正确拒绝）" : "❌ 失败"));
        assertFalse(result, "非法的 Token 必须被拒绝");
    }

    @Test
    @DisplayName("测试点4：从 Token 中准确解析用户主键 ID")
    void testGetUserIdFromToken() {
        System.out.println("========== 测试点4：解析用户ID ==========");
        Long userId = 5L;
        System.out.println("【步骤1】存入 userId = " + userId);

        String token = jwtUtil.generateToken(userId);
        String payload = new String(Base64.getUrlDecoder().decode(token.split("\\.")[1]));
        System.out.println("【步骤2】生成 Token，Payload = " + payload);
        System.out.println("【步骤3】验签通过并解析 sub 字段");

        Long parsed = jwtUtil.getUserIdFromToken(token);

        System.out.println("【解析结果】" + parsed);
        System.out.println("【断言】存入 " + userId + " == 解析出 " + parsed + " → " + (userId.equals(parsed) ? "✅ 通过" : "❌ 失败"));
        assertEquals(userId, parsed, "从 Token 中解析出的 userId 必须与存入值严格一致");
    }

    @Test
    @DisplayName("测试点5：非法 Token 解析用户ID安全返回 null")
    void testGetUserIdFromToken_invalid() {
        System.out.println("========== 测试点5：非法 Token 解析用户ID ==========");
        String fakeToken = "invalid.token.string";
        System.out.println("【输入】非法 Token = " + fakeToken);
        System.out.println("【步骤1】验签失败，捕获异常");
        System.out.println("【步骤2】安全返回 null，不向外泄漏异常堆栈");

        Long parsed = jwtUtil.getUserIdFromToken(fakeToken);

        System.out.println("【返回值】" + parsed + " → " + (parsed == null ? "✅ 通过（返回 null）" : "❌ 失败"));
        assertNull(parsed, "解析非法 Token 必须安全返回 null");
    }

    @Test
    @DisplayName("测试点6：增强版携带用户名与系统角色 Claims 的生成与解析")
    void testEnhancedTokenWithUsernameAndRole() {
        System.out.println("========== 测试点6：多维 Claims 解析测试 ==========");
        Long userId = 2L;
        String username = "student_zhang";
        String role = "STUDENT";

        String token = jwtUtil.generateToken(userId, username, role);
        assertNotNull(token);

        assertEquals(userId, jwtUtil.getUserIdFromToken(token));
        assertEquals(username, jwtUtil.getUsernameFromToken(token));
        assertEquals(role, jwtUtil.getRoleFromToken(token));

        System.out.println("【解析成功】用户ID=" + userId + ", 账号=" + username + ", 角色=" + role + " → ✅ 全部校验通过");
    }
}
