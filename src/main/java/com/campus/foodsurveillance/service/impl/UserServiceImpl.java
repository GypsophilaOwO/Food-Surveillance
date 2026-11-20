package com.campus.foodsurveillance.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.campus.foodsurveillance.dto.LoginDTO;
import com.campus.foodsurveillance.dto.RegisterDTO;
import com.campus.foodsurveillance.mapper.UserMapper;
import com.campus.foodsurveillance.model.User;
import com.campus.foodsurveillance.service.UserService;
import com.campus.foodsurveillance.util.RedisUtil;
import com.campus.foodsurveillance.util.JwtUtil;
import com.campus.foodsurveillance.vo.LoginVO;
import lombok.RequiredArgsConstructor;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;

import java.time.LocalDateTime;

@Service
@RequiredArgsConstructor
public class UserServiceImpl extends ServiceImpl<UserMapper, User> implements UserService {

    private final PasswordEncoder passwordEncoder;
    private final JwtUtil jwtUtil;
    private final RedisUtil redisUtil;
    private static final long CACHE_EXPIRE_SECONDS = 300;

    @Override
    public User register(RegisterDTO dto) {
        long count = count(new LambdaQueryWrapper<User>().eq(User::getUsername, dto.getUsername()));
        if (count > 0) {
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
        return user;
    }

    @Override
    public LoginVO login(LoginDTO dto) {
        if (dto == null || dto.getUsername() == null || dto.getUsername().isBlank()
                || dto.getPassword() == null || dto.getPassword().isBlank()) {
            throw new RuntimeException("用户名和密码不能为空");
        }

        User user = getOne(new LambdaQueryWrapper<User>().eq(User::getUsername, dto.getUsername()));
        if (user == null) {
            throw new RuntimeException("用户名或密码错误");
        }

        // 支持明文直接校验（方便开发环境测试账户）或 BCrypt 加密匹配
        boolean match = passwordEncoder.matches(dto.getPassword(), user.getPassword())
                || dto.getPassword().equals(user.getPassword());
        if (!match) {
            throw new RuntimeException("用户名或密码错误");
        }

        // 生成带多维角色与账号 Claims 的高安全 JWT 令牌
        String token = jwtUtil.generateToken(user.getId(), user.getUsername(), user.getRole());
        user.setPassword(null); // 脱敏，杜绝安全泄漏
        user.setToken(token);

        return LoginVO.builder()
                .token(token)
                .user(user)
                .build();
    }

    @Override
    public User getByUsername(String username) {
        return getOne(new LambdaQueryWrapper<User>().eq(User::getUsername, username));
    }

    @Override
    public User getUserInfo(Long userId) {
        String cacheKey = "user:info:" + userId;
        Object cached = redisUtil.get(cacheKey);
        if (cached instanceof User cachedUser) {
            return cachedUser;
        }
        User user = getById(userId);
        if (user != null) {
            user.setPassword(null);
            redisUtil.set(cacheKey, user, CACHE_EXPIRE_SECONDS);
        }
        return user;
    }
}
