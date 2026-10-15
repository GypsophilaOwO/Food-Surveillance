package com.campus.foodsurveillance.controller;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.model.CanteenStall;
import com.campus.foodsurveillance.service.CanteenStallService;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDateTime;
import java.util.List;

/**
 * 食堂档口管理接口
 */
@RestController
@RequestMapping("/stall")
@RequiredArgsConstructor
public class StallController {

    private final CanteenStallService stallService;

    @GetMapping("/list")
    public Result<List<CanteenStall>> listStalls() {
        return Result.success(stallService.list());
    }

    @GetMapping("/{id}")
    public Result<CanteenStall> getStall(@PathVariable Long id) {
        return Result.success(stallService.getById(id));
    }

    @PostMapping("/create")
    public Result<CanteenStall> createStall(@RequestBody CanteenStall stall) {
        stall.setCreateTime(LocalDateTime.now());
        if (stall.getStatus() == null) stall.setStatus(1);
        stallService.save(stall);
        return Result.success("档口创建成功", stall);
    }
}
