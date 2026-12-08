package com.campus.foodsurveillance.service;

import com.baomidou.mybatisplus.extension.service.IService;
import com.campus.foodsurveillance.dto.HealthProfileDTO;
import com.campus.foodsurveillance.model.UserHealthProfile;

public interface UserHealthProfileService extends IService<UserHealthProfile> {
    UserHealthProfile getByUserId(Long userId);
    UserHealthProfile saveOrUpdateProfile(HealthProfileDTO dto);
    boolean deleteByUserId(Long userId);
}
