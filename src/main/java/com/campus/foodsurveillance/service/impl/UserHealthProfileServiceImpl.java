package com.campus.foodsurveillance.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.campus.foodsurveillance.dto.HealthProfileDTO;
import com.campus.foodsurveillance.mapper.UserHealthProfileMapper;
import com.campus.foodsurveillance.model.UserHealthProfile;
import com.campus.foodsurveillance.service.UserHealthProfileService;
import com.campus.foodsurveillance.mapper.UserMapper;
import com.campus.foodsurveillance.exception.ResourceNotFoundException;
import org.springframework.transaction.annotation.Transactional;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.time.LocalDateTime;

@Slf4j
@Service
@RequiredArgsConstructor
public class UserHealthProfileServiceImpl extends ServiceImpl<UserHealthProfileMapper, UserHealthProfile> implements UserHealthProfileService {

    private final UserMapper users;

    @Override
    public UserHealthProfile getByUserId(Long userId) {
        // Personal warnings must read the current row even after a failed cache invalidation.
        return getOne(new LambdaQueryWrapper<UserHealthProfile>().eq(UserHealthProfile::getUserId, userId));
    }

    @Override
    @Transactional
    public UserHealthProfile saveOrUpdateProfile(HealthProfileDTO dto) {
        if (users.lockAccount(dto.getUserId()) == null) throw new ResourceNotFoundException("账号不存在");
        UserHealthProfile profile = getByUserId(dto.getUserId());
        if (profile == null) profile = UserHealthProfile.builder().userId(dto.getUserId()).build();
        // An omitted field keeps its value. JSON null is normalized to an explicit blank by the DTO.
        if (dto.getAllergens() != null) profile.setAllergens(dto.getAllergens());
        if (dto.getChronicConditions() != null) profile.setChronicConditions(dto.getChronicConditions());
        if (dto.getMetabolicTraits() != null) profile.setMetabolicTraits(dto.getMetabolicTraits());
        if (dto.getCurrentMedications() != null) profile.setCurrentMedications(dto.getCurrentMedications());
        if (dto.getDietaryPreference() != null) profile.setDietaryPreference(dto.getDietaryPreference());
        if (dto.getEmergencyContact() != null) profile.setEmergencyContact(dto.getEmergencyContact());
        if (dto.getEmergencyPhone() != null) profile.setEmergencyPhone(dto.getEmergencyPhone());
        profile.setUpdateTime(LocalDateTime.now());
        boolean saved = profile.getId() == null ? save(profile) : updateById(profile);
        if (!saved) throw new IllegalStateException("健康档案未保存，请刷新后重试");
        return profile;
    }

    @Override
    @Transactional
    public boolean deleteByUserId(Long userId) {
        if (userId == null || users.lockAccount(userId) == null) {
            return false;
        }
        boolean removed = remove(new LambdaQueryWrapper<UserHealthProfile>()
                .eq(UserHealthProfile::getUserId, userId));
        log.info("清空用户健康档案: userId={}, removed={}", userId, removed);
        return removed;
    }
}
