package com.campus.foodsurveillance.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.campus.foodsurveillance.dto.LoginDTO;
import com.campus.foodsurveillance.dto.RegisterDTO;
import com.campus.foodsurveillance.interceptor.JwtInterceptor;
import com.campus.foodsurveillance.mapper.UserMapper;
import com.campus.foodsurveillance.model.User;
import com.campus.foodsurveillance.service.UserService;
import com.campus.foodsurveillance.util.RedisUtil;
import com.campus.foodsurveillance.util.JwtUtil;
import com.campus.foodsurveillance.vo.LoginVO;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;

import java.time.LocalDateTime;

@Slf4j
@Service
@RequiredArgsConstructor
public class UserServiceImpl extends ServiceImpl<UserMapper, User> implements UserService {

    private final PasswordEncoder passwordEncoder;
    private final JwtUtil jwtUtil;
    private final RedisUtil redisUtil;
    private static final long CACHE_EXPIRE_SECONDS = 300;
    private static final String LOGIN_FAIL_KEY_PREFIX = "auth:login:fail:";
    private static final int MAX_LOGIN_FAIL_ATTEMPTS = 5;
    private static final long LOGIN_LOCK_SECONDS = 300;

    @Override
    public User register(RegisterDTO dto) {
        log.info("用户注册请求: username={}", dto != null ? dto.getUsername() : null);
        if (dto == null || dto.getUsername() == null || dto.getUsername().isBlank()
                || dto.getPassword() == null || dto.getPassword().isBlank()) {
            log.warn("注册失败: 用户名或密码为空");
            throw new RuntimeException("用户名和密码不能为空");
        }

        long count = count(new LambdaQueryWrapper<User>().eq(User::getUsername, dto.getUsername()));
        if (count > 0) {
            log.warn("注册失败: 用户名已存在, username={}", dto.getUsername());
            throw new RuntimeException("用户名已存在: " + dto.getUsername());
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
        save(user);
        log.info("用户注册成功: userId={}, username={}, role={}", user.getId(), user.getUsername(), user.getRole());
        return user;
    }

    @Override
    public LoginVO login(LoginDTO dto) {
        log.info("用户登录请求: username={}", dto != null ? dto.getUsername() : null);
        if (dto == null || dto.getUsername() == null || dto.getUsername().isBlank()
                || dto.getPassword() == null || dto.getPassword().isBlank()) {
            log.warn("登录失败: 用户名或密码为空");
            throw new RuntimeException("用户名和密码不能为空");
        }

        String normalizedUsername = dto.getUsername().trim();
        String failKey = LOGIN_FAIL_KEY_PREFIX + normalizedUsername.toLowerCase();
        Object failObj = redisUtil.get(failKey);
        if (failObj instanceof Number failNum && failNum.longValue() >= MAX_LOGIN_FAIL_ATTEMPTS) {
            log.warn("登录拦截: 连续失败次数过多已临时锁定, username={}", normalizedUsername);
            throw new RuntimeException("密码连续错误次数过多，账号已临时锁定 5 分钟，请稍后再试");
        }

        User user = getOne(new LambdaQueryWrapper<User>().eq(User::getUsername, normalizedUsername));
        if (user == null) {
            redisUtil.incrementWithTtl(failKey, LOGIN_LOCK_SECONDS);
            log.warn("登录失败: 用户名不存在, username={}", normalizedUsername);
            throw new RuntimeException("用户名或密码错误");
        }

        // 仅允许标准 BCrypt 强哈希验密，彻底移除明文比对分支
        String storedPassword = user.getPassword();
        boolean isBcryptHash = storedPassword != null
                && (storedPassword.startsWith("$2a$") || storedPassword.startsWith("$2b$") || storedPassword.startsWith("$2y$"));
        boolean match = isBcryptHash && passwordEncoder.matches(dto.getPassword(), storedPassword);
        if (!match) {
            Long fails = redisUtil.incrementWithTtl(failKey, LOGIN_LOCK_SECONDS);
            log.warn("登录失败: 密码错误, username={}, failCount={}", normalizedUsername, fails);
            throw new RuntimeException("用户名或密码错误");
        }

        redisUtil.delete(failKey);
        // 生成带多维角色、账号及商户绑定档口 Claims 的高安全 JWT 令牌
        String token = jwtUtil.generateToken(user.getId(), user.getUsername(), user.getRole(), user.getStallId());
        user.setPassword(null); // 脱敏，杜绝安全泄漏
        user.setToken(token);

        log.info("用户登录成功: userId={}, username={}, role={}, stallId={}",
                user.getId(), user.getUsername(), user.getRole(), user.getStallId());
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
            redisUtil.set(key, "1", ttl);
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
