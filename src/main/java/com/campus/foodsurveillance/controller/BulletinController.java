package com.campus.foodsurveillance.controller;

import com.campus.foodsurveillance.annotation.OwnerChange;

import com.campus.foodsurveillance.annotation.RequireRole;
import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.dto.BulletinPublishDTO;
import com.campus.foodsurveillance.model.EarlyWarningBulletin;
import com.campus.foodsurveillance.service.EarlyWarningBulletinService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDateTime;
import java.util.List;

/**
 * 食品安全全局预警通告接口
 */
@Tag(name = "9. 食品安全风险预警通告", description = "面向全域或指定餐饮商户发布紧急预警通报及生效通报查询")
@RestController
@RequestMapping("/bulletin")
@RequiredArgsConstructor
public class BulletinController {

    private final EarlyWarningBulletinService bulletinService;

    @Operation(summary = "获取当前生效中的预警通告", description = "获取全网各级正在生效执行的食品安全通告与防控指南")
    @GetMapping("/active")
    public Result<List<EarlyWarningBulletin>> getActiveBulletins() {
        return Result.success(bulletinService.getActiveBulletinsCached());
    }

    @Operation(summary = "发布食品安全紧急通报", description = "仅 ADMIN 监管部门可发布")
    @RequireRole("ADMIN")
    @PostMapping("/publish")
    @OwnerChange(OwnerChange.Kind.PUBLISH)
    public Result<EarlyWarningBulletin> publishBulletin(@Valid @RequestBody BulletinPublishDTO dto) {
        EarlyWarningBulletin bulletin = EarlyWarningBulletin.builder()
                .title(dto.getTitle().trim())
                .level(dto.getLevel().trim().toUpperCase())
                .publisher(dto.getPublisher() != null && !dto.getPublisher().isBlank()
                        ? dto.getPublisher().trim()
                        : "食品安全质量监管部")
                .content(dto.getContent().trim())
                .targetStallId(dto.getTargetStallId())
                .status(1)
                .createTime(LocalDateTime.now())
                .build();
        bulletinService.publishAndEvict(bulletin);
        return Result.success("预警通报发布成功", bulletin);
    }

    @Operation(summary = "撤销/解除预警通报", description = "仅 ADMIN 监管部门可将通告置为已解除")
    @RequireRole("ADMIN")
    @PostMapping("/{id}/revoke")
    @OwnerChange(OwnerChange.Kind.REVOKE)
    public Result<Boolean> revokeBulletin(@PathVariable Long id) {
        boolean ok = bulletinService.revokeAndEvict(id);
        if (!ok) {
            return Result.error(404, "预警通告不存在");
        }
        return Result.success("预警通告已解除", true);
    }
}
