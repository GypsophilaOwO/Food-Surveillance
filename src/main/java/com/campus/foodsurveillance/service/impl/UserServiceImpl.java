package com.campus.foodsurveillance.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.spring.service.impl.ServiceImpl;
import com.campus.foodsurveillance.dto.LoginDTO;
import com.campus.foodsurveillance.dto.RegisterDTO;
import com.campus.foodsurveillance.interceptor.JwtInterceptor;
import com.campus.foodsurveillance.mapper.UserMapper;
import com.campus.foodsurveillance.model.User;
import com.campus.foodsurveillance.service.AccountPasswords;
import com.campus.foodsurveillance.service.SiteAccounts;
import com.campus.foodsurveillance.service.SiteAccounts.Action;
import com.campus.foodsurveillance.service.UserService;
import com.campus.foodsurveillance.util.RedisUtil;
import com.campus.foodsurveillance.util.JwtUtil;
import com.campus.foodsurveillance.vo.LoginVO;
import com.campus.foodsurveillance.vo.RegisterVO;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;

@Slf4j
@Service
@RequiredArgsConstructor
public class UserServiceImpl extends ServiceImpl<UserMapper, User> implements UserService {

    @org.springframework.beans.factory.annotation.Value("${food.public-site:false}")
    private boolean publicSite;

    private final PasswordEncoder passwordEncoder;
    private final JwtUtil jwtUtil;
    private final RedisUtil redisUtil;
    private final SiteAccounts siteAccounts;
    private static final long CACHE_EXPIRE_SECONDS = 300;
    private static final String LOGIN_FAIL_KEY_PREFIX = "auth:login:fail:";
    private static final int MAX_LOGIN_FAIL_ATTEMPTS = 5;
    private static final long LOGIN_LOCK_SECONDS = 300;

    @Override
    @Transactional
    public RegisterVO register(RegisterDTO dto) {
        log.info("用户注册请求");
        if (dto == null || dto.getUsername() == null || dto.getUsername().isBlank()
                || dto.getPassword() == null || dto.getPassword().isBlank()) {
            log.warn("注册失败: 用户名或密码为空");
            throw new RuntimeException("用户名和密码不能为空");
        }

        dto.setUsername(dto.getUsername().trim());
        if (publicSite && (dto.getUsername().length() < 3 || dto.getUsername().chars().anyMatch(Character::isISOControl)
                || !AccountPasswords.acceptable(dto.getPassword()))) {
            throw new IllegalArgumentException("用户名至少 3 个字符，密码至少 10 个字符且最多 72 个 UTF-8 字节");
        }
        long count = count(new LambdaQueryWrapper<User>().eq(User::getUsername, dto.getUsername()));
        if (count > 0) {
            log.warn("注册失败: 用户名已存在");
            throw new IllegalArgumentException("注册未完成，请检查信息或更换用户名");
        }

        User user = User.builder()
                .username(dto.getUsername())
                .password(passwordEncoder.encode(dto.getPassword()))
                .realName(dto.getRealName())
                // Public registration must never grant privileged roles.
                .role("STUDENT")
                .email(dto.getEmail())
                .phone(dto.getPhone())
                .department(dto.getDepartment())
                .createTime(LocalDateTime.now())
                .build();
        if (!save(user) || user.getId() == null) throw new IllegalStateException("未能创建账号");
        String recoveryCode = publicSite ? siteAccounts.registerPersonalAccount(user) : null;
        log.info("用户注册成功: userId={}", user.getId());
        return new RegisterVO(user.getId(), user.getUsername(), user.getRole(), recoveryCode);
    }

    @Override
    public LoginVO login(LoginDTO dto) {
        log.info("用户登录请求");
        if (dto == null || dto.getUsername() == null || dto.getUsername().isBlank()
                || dto.getPassword() == null || dto.getPassword().isBlank()) {
            log.warn("登录失败: 用户名或密码为空");
            throw new RuntimeException("用户名和密码不能为空");
        }

        String normalizedUsername = dto.getUsername().trim();
        User user = getOne(new LambdaQueryWrapper<User>().eq(User::getUsername, normalizedUsername));
        // Public owner authentication has no password, bootstrap or legacy OTP fallback.
        if (publicSite && user != null && (Long.valueOf(1L).equals(user.getId()) || "ADMIN".equalsIgnoreCase(user.getRole()))) {
            siteAccounts.record(Action.LOGIN_FAILED, user.getId());
            throw new RuntimeException("请使用站主通行密钥");
        }
        // MySQL can match accent/case aliases. Count attempts against the canonical account.
        String name = (publicSite && user != null ? user.getUsername() : normalizedUsername)
                .toLowerCase(java.util.Locale.ROOT);
        String failKey = LOGIN_FAIL_KEY_PREFIX + (publicSite ? JwtUtil.sha256Hex(name) : name);
        Object failObj = publicSite ? redisUtil.loginFailures(failKey) : redisUtil.get(failKey);
        if (failObj instanceof Number failNum && failNum.longValue() >= MAX_LOGIN_FAIL_ATTEMPTS) {
            if (publicSite) siteAccounts.record(Action.LOGIN_LOCKED, user == null ? null : user.getId());
            log.warn("登录拦截: 连续失败次数过多已临时锁定");
            throw new RuntimeException("密码连续错误次数过多，账号已临时锁定 5 分钟，请稍后再试");
        }

        if (user == null) {
            if (publicSite) redisUtil.recordLoginFailure(failKey, LOGIN_LOCK_SECONDS);
            else redisUtil.incrementWithTtl(failKey, LOGIN_LOCK_SECONDS);
            if (publicSite) siteAccounts.record(Action.LOGIN_FAILED, null);
            log.warn("登录失败: 账号验证未通过");
            throw new RuntimeException("用户名或密码错误");
        }

        // 仅允许标准 BCrypt 强哈希验密，彻底移除明文比对分支
        String storedPassword = user.getPassword();
        boolean isBcryptHash = storedPassword != null
                && (storedPassword.startsWith("$2a$") || storedPassword.startsWith("$2b$") || storedPassword.startsWith("$2y$"));
        boolean match = isBcryptHash && passwordEncoder.matches(dto.getPassword(), storedPassword);
        if (!match) {
            Long fails = publicSite ? redisUtil.recordLoginFailure(failKey, LOGIN_LOCK_SECONDS)
                    : redisUtil.incrementWithTtl(failKey, LOGIN_LOCK_SECONDS);
            if (publicSite) siteAccounts.record(Action.LOGIN_FAILED, user.getId());
            log.warn("登录失败: 密码错误, failCount={}", fails);
            throw new RuntimeException("用户名或密码错误");
        }

        String token = publicSite ? siteAccounts.signIn(user)
                : jwtUtil.generateToken(user.getId(), user.getUsername(), user.getRole(), user.getStallId());
        if (token == null) {
            if (publicSite) redisUtil.recordLoginFailure(failKey, LOGIN_LOCK_SECONDS);
            throw new RuntimeException("登录失败");
        }
        redisUtil.delete(failKey);
        user.setPassword(null); // 脱敏，杜绝安全泄漏
        user.setToken(token);

        log.info("用户登录成功: userId={}", user.getId());
        return LoginVO.builder()
                .token(token)
                .user(user)
                .build();
    }

    @Override
    public void logout(String token) {
        if (token == null || token.isBlank()) {
            return;
        }
        long ttl = jwtUtil.getRemainingTtlSeconds(token);
        if (ttl > 0) {
            String key = JwtInterceptor.BLACKLIST_KEY_PREFIX + JwtUtil.sha256Hex(token);
            if (publicSite) {
                redisUtil.revoke(key, ttl);
                siteAccounts.record(Action.LOGOUT, jwtUtil.getUserIdFromToken(token));
            } else {
                redisUtil.set(key, "1", ttl);
            }
            log.info("用户主动登出，JWT 已加入 Redis 黑名单: ttl={}s", ttl);
        }
    }

    @Override
    public User getByUsername(String username) {
        log.debug("根据用户名查询用户: username={}", username);
        return getOne(new LambdaQueryWrapper<User>().eq(User::getUsername, username));
    }

    @Override
    public User getUserInfo(Long userId) {
        if (publicSite) {
            User user = getById(userId);
            if (user != null) user.setPassword(null);
            return user;
        }
        String cacheKey = "user:info:" + userId;
        Object cached = redisUtil.get(cacheKey);
        if (cached instanceof User cachedUser) {
            log.debug("从缓存获取用户信息: key={}", cacheKey);
            return cachedUser;
        }
        User user = getById(userId);
        if (user != null) {
            user.setPassword(null);
            redisUtil.set(cacheKey, user, CACHE_EXPIRE_SECONDS);
            log.debug("从数据库加载用户信息并写入缓存: userId={}", userId);
        } else {
            log.warn("查询用户信息失败, 用户不存在: userId={}", userId);
        }
        return user;
    }
}
