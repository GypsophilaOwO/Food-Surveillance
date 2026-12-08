package com.campus.foodsurveillance.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.campus.foodsurveillance.dto.HealthProfileDTO;
import com.campus.foodsurveillance.mapper.UserHealthProfileMapper;
import com.campus.foodsurveillance.model.UserHealthProfile;
import com.campus.foodsurveillance.service.UserHealthProfileService;
import com.campus.foodsurveillance.util.RedisUtil;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.time.LocalDateTime;

@Slf4j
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
            log.debug("从缓存获取用户健康档案: key={}", cacheKey);
            return profile;
        }
        UserHealthProfile profile = getOne(new LambdaQueryWrapper<UserHealthProfile>().eq(UserHealthProfile::getUserId, userId));
        if (profile != null) {
            redisUtil.set(cacheKey, profile, CACHE_EXPIRE_SECONDS);
            log.debug("加载用户健康档案并写入缓存: userId={}", userId);
        }
        return profile;
    }

    @Override
    public UserHealthProfile saveOrUpdateProfile(HealthProfileDTO dto) {
        log.info("保存或更新用户健康档案请求: userId={}", dto.getUserId());
        UserHealthProfile profile = getByUserId(dto.getUserId());
        if (profile == null) {
            profile = UserHealthProfile.builder()
                    .userId(dto.getUserId())
                    .allergens(dto.getAllergens())
                    .chronicConditions(dto.getChronicConditions())
                    .metabolicTraits(dto.getMetabolicTraits())
                    .currentMedications(dto.getCurrentMedications())
                    .dietaryPreference(dto.getDietaryPreference())
                    .emergencyContact(dto.getEmergencyContact())
                    .emergencyPhone(dto.getEmergencyPhone())
                    .updateTime(LocalDateTime.now())
                    .build();
            save(profile);
            log.info("新建用户健康档案成功: userId={}, profileId={}", dto.getUserId(), profile.getId());
        } else {
            profile.setAllergens(dto.getAllergens());
            profile.setChronicConditions(dto.getChronicConditions());
            profile.setMetabolicTraits(dto.getMetabolicTraits());
            profile.setCurrentMedications(dto.getCurrentMedications());
            profile.setDietaryPreference(dto.getDietaryPreference());
            profile.setEmergencyContact(dto.getEmergencyContact());
            profile.setEmergencyPhone(dto.getEmergencyPhone());
            profile.setUpdateTime(LocalDateTime.now());
            updateById(profile);
            log.info("更新用户健康档案成功: userId={}, profileId={}", dto.getUserId(), profile.getId());
        }
        redisUtil.delete("health-profile:user:" + dto.getUserId());
        return profile;
    }

    @Override
    public boolean deleteByUserId(Long userId) {
        if (userId == null) {
            return false;
        }
        boolean removed = remove(new LambdaQueryWrapper<UserHealthProfile>()
                .eq(UserHealthProfile::getUserId, userId));
        redisUtil.delete("health-profile:user:" + userId);
        log.info("清空用户健康档案: userId={}, removed={}", userId, removed);
        return removed;
    }
}
