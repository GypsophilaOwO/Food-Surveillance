package com.campus.foodsurveillance.controller;

import com.campus.foodsurveillance.annotation.OwnerChange;

import com.campus.foodsurveillance.annotation.RequireRole;
import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.dto.StallCreateDTO;
import com.campus.foodsurveillance.model.CanteenStall;
import com.campus.foodsurveillance.service.CanteenStallService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;

/**
 * 餐饮商户与档口管理接口
 */
@Tag(name = "3. 餐饮商户与档口管理", description = "餐饮单位准入建档、卫生信誉综合评分与安全等级评级接口")
@RestController
@RequestMapping("/stall")
@RequiredArgsConstructor
public class StallController {

    private final CanteenStallService stallService;

    @Operation(summary = "查询所有餐饮商户列表", description = "获取全网所有合作餐饮商户/档口清单、安全等级及卫生评分（支持按 CN/US 数据域筛选）")
    @GetMapping("/list")
    public Result<List<CanteenStall>> listStalls(
            @Parameter(description = "数据域分区 (CN/US)(可选)") @RequestParam(required = false) String dataDomain) {
        return Result.success(stallService.listCached(dataDomain));
    }

    @Operation(summary = "查询指定商户详情", description = "根据商户ID查询负责人、联系电话、卫生评分及营业状态")
    @GetMapping("/{id}")
    public Result<CanteenStall> getStall(@Parameter(description = "商户档口ID", required = true) @PathVariable Long id) {
        return Result.success(stallService.getById(id));
    }

    @Operation(summary = "录入新增餐饮商户", description = "仅 ADMIN 管理员可创建商户档口")
    @RequireRole("ADMIN")
    @PostMapping("/create")
    @OwnerChange(OwnerChange.Kind.STALL_CREATE)
    public Result<CanteenStall> createStall(@Valid @RequestBody StallCreateDTO dto) {
        CanteenStall stall = CanteenStall.builder()
                .canteenName(dto.getCanteenName().trim())
                .stallName(dto.getStallName().trim())
                .managerName(dto.getManagerName())
                .contactPhone(dto.getContactPhone())
                .hygieneScore(dto.getHygieneScore() != null ? dto.getHygieneScore() : new BigDecimal("95.00"))
                .safetyGrade(dto.getSafetyGrade() != null ? dto.getSafetyGrade() : "A")
                .status(dto.getStatus() != null ? dto.getStatus() : 1)
                .dataDomain(dto.getDataDomain() != null && !dto.getDataDomain().isBlank()
                        ? dto.getDataDomain().trim().toUpperCase()
                        : "CN")
                .createTime(LocalDateTime.now())
                .build();
        stallService.createAndEvict(stall);
        return Result.success("档口创建成功", stall);
    }

    @Operation(summary = "切换档口营业/停业整顿状态", description = "仅 ADMIN 可操作 (1:正常, 0:停业整顿)")
    @RequireRole("ADMIN")
    @PostMapping("/{id}/status")
    @OwnerChange(OwnerChange.Kind.STALL_STATUS)
    public Result<Boolean> updateStatus(@PathVariable Long id, @RequestParam Integer status) {
        if (status == null || (status != 0 && status != 1)) {
            return Result.error(400, "营业状态只能为 0 或 1");
        }
        boolean ok = stallService.updateStatusAndEvict(id, status);
        if (!ok) {
            return Result.error(404, "商户档口不存在");
        }
        return Result.success("档口状态更新成功", true);
    }
}
