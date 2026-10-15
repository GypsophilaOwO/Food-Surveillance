package com.campus.foodsurveillance.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.campus.foodsurveillance.dto.LoginDTO;
import com.campus.foodsurveillance.dto.RegisterDTO;
import com.campus.foodsurveillance.mapper.UserMapper;
import com.campus.foodsurveillance.model.User;
import com.campus.foodsurveillance.service.UserService;
import lombok.RequiredArgsConstructor;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;

import java.time.LocalDateTime;

@Service
@RequiredArgsConstructor
public class UserServiceImpl extends ServiceImpl<UserMapper, User> implements UserService {

    private final PasswordEncoder passwordEncoder;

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
                .role(dto.getRole() != null ? dto.getRole() : "STUDENT")
                .email(dto.getEmail())
                .phone(dto.getPhone())
                .department(dto.getDepartment())
                .createTime(LocalDateTime.now())
                .build();
        save(user);
        return user;
    }

    @Override
    public User login(LoginDTO dto) {
        User user = getOne(new LambdaQueryWrapper<User>().eq(User::getUsername, dto.getUsername()));
        if (user == null) {
            throw new RuntimeException("用户不存在");
        }
        // 支持明文直接校验（方便开发环境测试测试账户）或 BCrypt 加密匹配
        boolean match = passwordEncoder.matches(dto.getPassword(), user.getPassword())
                || dto.getPassword().equals(user.getPassword());
        if (!match) {
            throw new RuntimeException("密码错误");
        }
        return user;
    }

    @Override
    public User getByUsername(String username) {
        return getOne(new LambdaQueryWrapper<User>().eq(User::getUsername, username));
    }
}
