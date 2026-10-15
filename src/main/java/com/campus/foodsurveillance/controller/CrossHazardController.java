package com.campus.foodsurveillance.controller;

import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.dto.DishCheckDTO;
import com.campus.foodsurveillance.dto.MultiDishCrossCheckDTO;
import com.campus.foodsurveillance.model.CrossHazardRule;
import com.campus.foodsurveillance.service.CrossHazardDetectionService;
import com.campus.foodsurveillance.mapper.CrossHazardRuleMapper;
import com.campus.foodsurveillance.vo.CrossHazardDetailVO;
import com.campus.foodsurveillance.vo.DishSafetyReportVO;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

import java.util.List;

/**
 * 成分交叉隐患检测核心接口
 */
@RestController
@RequestMapping("/cross-hazard")
@RequiredArgsConstructor
public class CrossHazardController {

    private final CrossHazardDetectionService crossHazardDetectionService;
    private final CrossHazardRuleMapper crossHazardRuleMapper;

    /**
     * 查询成分交叉危险规则知识库
     */
    @GetMapping("/rules")
    public Result<List<CrossHazardRule>> listRules() {
        return Result.success(crossHazardRuleMapper.selectList(null));
    }

    /**
     * 单菜品内部成分交叉安全隐患检测与机器学习评级
     */
    @PostMapping("/inspect-dish")
    public Result<DishSafetyReportVO> inspectDish(@RequestBody DishCheckDTO dto) {
        if (dto.getDishId() == null) {
            return Result.error(400, "菜品ID不能为空");
        }
        DishSafetyReportVO report = crossHazardDetectionService.inspectDish(dto);
        return Result.success("成分交叉检测完成", report);
    }

    /**
     * 跨菜品组合同餐摄入成分交叉相克检测
     */
    @PostMapping("/detect-multi-dish")
    public Result<List<CrossHazardDetailVO>> detectMultiDish(@RequestBody MultiDishCrossCheckDTO dto) {
        if (dto.getDishIds() == null || dto.getDishIds().size() < 2) {
            return Result.error(400, "跨菜品检测至少需要选择两个菜品");
        }
        List<CrossHazardDetailVO> details = crossHazardDetectionService.detectMultiDishCrossHazards(dto);
        return Result.success("跨菜品成分碰撞检测完成", details);
    }
}
