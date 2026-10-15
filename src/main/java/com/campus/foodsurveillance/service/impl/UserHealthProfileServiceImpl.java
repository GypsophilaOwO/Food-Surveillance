package com.campus.foodsurveillance.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.campus.foodsurveillance.dto.HealthProfileDTO;
import com.campus.foodsurveillance.mapper.UserHealthProfileMapper;
import com.campus.foodsurveillance.model.UserHealthProfile;
import com.campus.foodsurveillance.service.UserHealthProfileService;
import org.springframework.stereotype.Service;

import java.time.LocalDateTime;

@Service
public class UserHealthProfileServiceImpl extends ServiceImpl<UserHealthProfileMapper, UserHealthProfile> implements UserHealthProfileService {

    @Override
    public UserHealthProfile getByUserId(Long userId) {
        return getOne(new LambdaQueryWrapper<UserHealthProfile>().eq(UserHealthProfile::getUserId, userId));
    }

    @Override
    public UserHealthProfile saveOrUpdateProfile(HealthProfileDTO dto) {
        UserHealthProfile profile = getByUserId(dto.getUserId());
        if (profile == null) {
            profile = UserHealthProfile.builder()
                    .userId(dto.getUserId())
                    .allergens(dto.getAllergens())
                    .chronicConditions(dto.getChronicConditions())
                    .metabolicTraits(dto.getMetabolicTraits())
                    .dietaryPreference(dto.getDietaryPreference())
                    .emergencyContact(dto.getEmergencyContact())
                    .emergencyPhone(dto.getEmergencyPhone())
                    .updateTime(LocalDateTime.now())
                    .build();
            save(profile);
        } else {
            profile.setAllergens(dto.getAllergens());
            profile.setChronicConditions(dto.getChronicConditions());
            profile.setMetabolicTraits(dto.getMetabolicTraits());
            profile.setDietaryPreference(dto.getDietaryPreference());
            profile.setEmergencyContact(dto.getEmergencyContact());
            profile.setEmergencyPhone(dto.getEmergencyPhone());
            profile.setUpdateTime(LocalDateTime.now());
            updateById(profile);
        }
        return profile;
    }
}
