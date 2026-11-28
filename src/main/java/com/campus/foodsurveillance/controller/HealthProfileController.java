package com.campus.foodsurveillance.controller;

import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.dto.HealthProfileDTO;
import com.campus.foodsurveillance.model.UserHealthProfile;
import com.campus.foodsurveillance.service.UserHealthProfileService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

/**
 * 消费者个性化健康档案接口 (过敏原、痛风/高尿酸、糖尿病、乳糖不耐受等特质)
 */
@Tag(name = "2. 消费者个性化健康档案", description = "就餐者致敏原清单、慢病代谢指标与饮食偏好管理")
@RestController
@RequestMapping("/health-profile")
@RequiredArgsConstructor
public class HealthProfileController {

    private final UserHealthProfileService healthProfileService;

    @Operation(summary = "查询消费者健康档案", description = "仅本人或 ADMIN 可查看，防止跨用户隐私越权")
    @GetMapping("/{userId}")
    public Result<UserHealthProfile> getProfile(@Parameter(description = "关联用户主键ID", required = true) @PathVariable Long userId) {
        if (!UserContext.isSelfOrAdmin(userId)) {
            return Result.error(403, "无权访问其他用户的个人健康档案");
        }
        UserHealthProfile profile = healthProfileService.getByUserId(userId);
        return Result.success(profile);
    }

    @Operation(summary = "保存或更新健康档案", description = "仅本人或 ADMIN 可更新致敏原、慢病与紧急联系人")
    @PostMapping("/save")
    public Result<UserHealthProfile> saveOrUpdate(@Valid @RequestBody HealthProfileDTO dto) {
        if (dto.getUserId() == null) {
            return Result.error(400, "用户ID不能为空");
        }
        if (!UserContext.isSelfOrAdmin(dto.getUserId())) {
            return Result.error(403, "无权修改其他用户的个人健康档案");
        }
        UserHealthProfile profile = healthProfileService.saveOrUpdateProfile(dto);
        return Result.success("健康档案更新成功", profile);
    }
}
