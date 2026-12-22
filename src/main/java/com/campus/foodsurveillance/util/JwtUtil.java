package com.campus.foodsurveillance.util;

import io.jsonwebtoken.Claims;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import jakarta.annotation.PostConstruct;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import javax.crypto.SecretKey;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Date;

/**
 * JWT (JSON Web Token) 身份认证工具类
 * 基于 JJWT 0.12.3 最新标准规范开发
 * 提供基于 HMAC-SHA256 的无状态 Token 颁发、有效性验签与载荷 Claims 逆向解析能力
 */
@Slf4j
@Component
public class JwtUtil {

    private static final String DEFAULT_DEV_SECRET = "food-surveillance-system-jwt-secret-key-2026-safe-security-token-architecture";

    @Value("${jwt.secret:food-surveillance-system-jwt-secret-key-2026-safe-security-token-architecture}")
    private String secret;

    @Value("${jwt.expiration:604800000}")
    private Long expiration;

    @PostConstruct
    void checkSecretStrength() {
        if (DEFAULT_DEV_SECRET.equals(secret)) {
            log.warn("安全提醒：当前正在使用默认开发 JWT 密钥，生产部署请务必通过环境变量 JWT_SECRET 覆盖！");
        }
    }

    private SecretKey getSigningKey() {
        return Keys.hmacShaKeyFor(secret.getBytes(StandardCharsets.UTF_8));
    }

    /**
     * 基础版：根据用户ID生成 Token (有效期 7 天)
     *
     * @param userId 用户主键ID
     * @return 紧凑型 JWT 字符串
     */
    public String generateToken(Long userId) {
        Date now = new Date();
        Date expirationDate = new Date(now.getTime() + expiration);

        return Jwts.builder()
                .subject(userId.toString())
                .issuedAt(now)
                .expiration(expirationDate)
                .signWith(getSigningKey())
                .compact();
    }

    /**
     * 增强版：生成同时携带用户ID、账号与系统角色的 JWT 认证令牌
     *
     * @param userId   用户ID
     * @param username 用户账号
     * @param role     角色标识 (ADMIN, STUDENT, STALL_STAFF)
     * @return 紧凑型 JWT 字符串
     */
    public String generateToken(Long userId, String username, String role) {
        return generateToken(userId, username, role, null);
    }

    /**
     * 多租户增强版：生成携带用户ID、账号、角色及商户绑定档口ID 的 JWT 令牌
     */
    public String generateToken(Long userId, String username, String role, Long stallId) {
        return generateToken(userId, username, role, stallId, 0L);
    }

    public String generateToken(Long userId, String username, String role, Long stallId, long accessVersion) {
        Date now = new Date();
        long ttl = "ADMIN".equals(role) ? Math.min(expiration, 2 * 60 * 60 * 1000L) : expiration;
        Date expirationDate = new Date(now.getTime() + ttl);

        var builder = Jwts.builder()
                .id(java.util.UUID.randomUUID().toString())
                .claim("accessVersion", accessVersion)
                .subject(userId.toString())
                .claim("username", username)
                .claim("role", role)
                .issuedAt(now)
                .expiration(expirationDate);
        if (stallId != null) {
            builder.claim("stallId", stallId);
        }
        return builder.signWith(getSigningKey()).compact();
    }

    /**
     * 验证 Token 的合法性 (防篡改验签 + 过期时间校验)
     *
     * @param token 待校验的 Token
     * @return true-合法有效，false-非法/篡改/过期
     */
    public boolean validateToken(String token) {
        try {
            Jwts.parser()
                    .verifyWith(getSigningKey())
                    .build()
                    .parseSignedClaims(token);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    /**
     * 从 Token 中解析用户主键 ID
     *
     * @param token JWT 字符串
     * @return 用户ID，解析失败返回 null
     */
    public Long getUserIdFromToken(String token) {
        try {
            Claims claims = Jwts.parser()
                    .verifyWith(getSigningKey())
                    .build()
                    .parseSignedClaims(token)
                    .getPayload();
            return Long.parseLong(claims.getSubject());
        } catch (Exception e) {
            return null;
        }
    }

    /**
     * 从 Token 中解析用户登录账号
     *
     * @param token JWT 字符串
     * @return 用户名，解析失败返回 null
     */
    public String getUsernameFromToken(String token) {
        try {
            Claims claims = Jwts.parser()
                    .verifyWith(getSigningKey())
                    .build()
                    .parseSignedClaims(token)
                    .getPayload();
            return claims.get("username", String.class);
        } catch (Exception e) {
            return null;
        }
    }

    /**
     * 从 Token 中解析系统角色
     *
     * @param token JWT 字符串
     * @return 系统角色标识，解析失败返回 null
     */
    public String getRoleFromToken(String token) {
        try {
            Claims claims = Jwts.parser()
                    .verifyWith(getSigningKey())
                    .build()
                    .parseSignedClaims(token)
                    .getPayload();
            return claims.get("role", String.class);
        } catch (Exception e) {
            return null;
        }
    }

    /**
     * 从 Token 中解析商户绑定的档口 ID（非商户账号返回 null）
     */
    public Long getStallIdFromToken(String token) {
        try {
            Claims claims = getClaimsFromToken(token);
            if (claims == null) {
                return null;
            }
            Object raw = claims.get("stallId");
            if (raw instanceof Number num) {
                return num.longValue();
            }
            if (raw instanceof String str && !str.isBlank()) {
                return Long.parseLong(str.trim());
            }
            return null;
        } catch (Exception e) {
            return null;
        }
    }

    /**
     * 获取 Token 全部 Claims 声明载荷
     */
    public Claims getClaimsFromToken(String token) {
        try {
            return Jwts.parser()
                    .verifyWith(getSigningKey())
                    .build()
                    .parseSignedClaims(token)
                    .getPayload();
        } catch (Exception e) {
            return null;
        }
    }

    /**
     * 计算 Token 剩余有效期（秒），用于注销黑名单 TTL 对齐
     */
    public long getRemainingTtlSeconds(String token) {
        Claims claims = getClaimsFromToken(token);
        if (claims == null || claims.getExpiration() == null) {
            return 0L;
        }
        long diffMs = claims.getExpiration().getTime() - System.currentTimeMillis();
        return Math.max(0L, (diffMs + 999L) / 1000L);
    }

    /**
     * 对 JWT 做 SHA-256 摘要作为 Redis 黑名单 Key，避免存储完整明文凭证
     */
    public static String sha256Hex(String token) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest(token.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder(digest.length * 2);
            for (byte b : digest) {
                sb.append(String.format("%02x", b));
            }
            return sb.toString();
        } catch (Exception e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }
}
