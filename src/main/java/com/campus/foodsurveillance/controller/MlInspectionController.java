package com.campus.foodsurveillance.controller;

import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.dto.DishCheckDTO;
import com.campus.foodsurveillance.model.HazardInspectionLog;
import com.campus.foodsurveillance.service.MlInspectionService;
import com.campus.foodsurveillance.vo.DishSafetyReportVO;
import com.campus.foodsurveillance.vo.ModelMetricsVO;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

/**
 * 机器学习食品安全隐患智能排查与模型监控接口
 */
@RestController
@RequestMapping("/ml-inspection")
@RequiredArgsConstructor
public class MlInspectionController {

    private final MlInspectionService mlInspectionService;

    /**
     * 智能巡检并写入监管日志
     */
    @PostMapping("/run")
    public Result<DishSafetyReportVO> runInspection(@RequestBody DishCheckDTO dto) {
        if (dto.getDishId() == null) {
            return Result.error(400, "菜品ID不能为空");
        }
        DishSafetyReportVO report = mlInspectionService.inspectAndLog(dto);
        return Result.success("智能隐患排查完成并已建档", report);
    }

    /**
     * 查看机器学习模型运行状态、准确率与特征贡献度
     */
    @GetMapping("/model-metrics")
    public Result<ModelMetricsVO> getModelMetrics() {
        return Result.success(mlInspectionService.getModelMetrics());
    }

    /**
     * 查看所有待整改隐患记录
     */
    @GetMapping("/pending-list")
    public Result<List<HazardInspectionLog>> getPendingList() {
        return Result.success(mlInspectionService.getPendingInspections());
    }

    /**
     * 提交隐患整改处理反馈
     */
    @PostMapping("/rectify")
    public Result<Boolean> rectify(@RequestBody Map<String, Object> body) {
        Long id = Long.valueOf(body.get("inspectionId").toString());
        String status = body.getOrDefault("status", "RECTIFIED").toString();
        String remark = body.getOrDefault("remark", "已完成配方整改与温控优化").toString();
        boolean ok = mlInspectionService.updateRectification(id, status, remark);
        return Result.success("整改状态更新成功", ok);
    }
}
