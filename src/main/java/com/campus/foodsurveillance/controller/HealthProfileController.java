package com.campus.foodsurveillance.controller;

import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.dto.HealthProfileDTO;
import com.campus.foodsurveillance.model.UserHealthProfile;
import com.campus.foodsurveillance.service.UserHealthProfileService;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

/**
 * 用户/消费者个性化健康档案接口 (过敏原、痛风/高尿酸、糖尿病、乳糖不耐受等特质)
 */
@RestController
@RequestMapping("/health-profile")
@RequiredArgsConstructor
public class HealthProfileController {

    private final UserHealthProfileService healthProfileService;

    @GetMapping("/{userId}")
    public Result<UserHealthProfile> getProfile(@PathVariable Long userId) {
        UserHealthProfile profile = healthProfileService.getByUserId(userId);
        return Result.success(profile);
    }

    @PostMapping("/save")
    public Result<UserHealthProfile> saveOrUpdate(@RequestBody HealthProfileDTO dto) {
        if (dto.getUserId() == null) {
            return Result.error(400, "用户ID不能为空");
        }
        UserHealthProfile profile = healthProfileService.saveOrUpdateProfile(dto);
        return Result.success("健康档案更新成功", profile);
    }
}
