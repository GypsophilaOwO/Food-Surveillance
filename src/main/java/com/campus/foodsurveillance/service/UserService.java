package com.campus.foodsurveillance.service;

import com.baomidou.mybatisplus.extension.service.IService;
import com.campus.foodsurveillance.dto.LoginDTO;
import com.campus.foodsurveillance.dto.RegisterDTO;
import com.campus.foodsurveillance.model.User;
import com.campus.foodsurveillance.vo.LoginVO;

public interface UserService extends IService<User> {
    User register(RegisterDTO dto);
    LoginVO login(LoginDTO dto);
    void logout(String token);
    User getByUsername(String username);
    User getUserInfo(Long userId);
}
