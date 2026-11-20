package com.campus.foodsurveillance.controller;

import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.model.CanteenStall;
import com.campus.foodsurveillance.service.CanteenStallService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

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

    @Operation(summary = "查询所有餐饮商户列表", description = "获取全网所有合作餐饮商户/档口清单、安全等级及卫生评分")
    @GetMapping("/list")
    public Result<List<CanteenStall>> listStalls() {
        return Result.success(stallService.listCached());
    }

    @Operation(summary = "查询指定商户详情", description = "根据商户ID查询负责人、联系电话、卫生评分及营业状态")
    @GetMapping("/{id}")
    public Result<CanteenStall> getStall(@Parameter(description = "商户档口ID", required = true) @PathVariable Long id) {
        return Result.success(stallService.getById(id));
    }

    @Operation(summary = "录入新增餐饮商户", description = "新商户入驻建档，初始化卫生综合评分与食品安全评级")
    @PostMapping("/create")
    public Result<CanteenStall> createStall(@Valid @RequestBody CanteenStall stall) {
        stall.setCreateTime(LocalDateTime.now());
        if (stall.getStatus() == null) stall.setStatus(1);
        stallService.createAndEvict(stall);
        return Result.success("档口创建成功", stall);
    }
}
