package com.campus.foodsurveillance.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.campus.foodsurveillance.dto.HealthProfileDTO;
import com.campus.foodsurveillance.mapper.UserHealthProfileMapper;
import com.campus.foodsurveillance.model.UserHealthProfile;
import com.campus.foodsurveillance.service.UserHealthProfileService;
import com.campus.foodsurveillance.util.RedisUtil;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

import java.time.LocalDateTime;
import java.util.concurrent.TimeUnit;

@Service
@RequiredArgsConstructor
public class UserHealthProfileServiceImpl extends ServiceImpl<UserHealthProfileMapper, UserHealthProfile> implements UserHealthProfileService {

    private final RedisUtil redisUtil;
    private static final long CACHE_EXPIRE_SECONDS = 300;

    @Override
    public UserHealthProfile getByUserId(Long userId) {
        String cacheKey = "health-profile:user:" + userId;
        Object cached = redisUtil.get(cacheKey);
        if (cached instanceof UserHealthProfile profile) {
            return profile;
        }
        UserHealthProfile profile = getOne(new LambdaQueryWrapper<UserHealthProfile>().eq(UserHealthProfile::getUserId, userId));
        if (profile != null) {
            redisUtil.set(cacheKey, profile, CACHE_EXPIRE_SECONDS);
        }
        return profile;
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
        redisUtil.delete("health-profile:user:" + dto.getUserId());
        return profile;
    }
}
