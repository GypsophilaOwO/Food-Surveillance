package com.campus.foodsurveillance.service;

import com.baomidou.mybatisplus.extension.service.IService;
import com.campus.foodsurveillance.dto.LoginDTO;
import com.campus.foodsurveillance.dto.RegisterDTO;
import com.campus.foodsurveillance.model.User;

public interface UserService extends IService<User> {
    User register(RegisterDTO dto);
    User login(LoginDTO dto);
    User getByUsername(String username);
}
