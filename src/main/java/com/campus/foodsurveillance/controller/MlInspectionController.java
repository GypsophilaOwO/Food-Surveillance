package com.campus.foodsurveillance.controller;

import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.dto.DishCheckDTO;
import com.campus.foodsurveillance.model.HazardInspectionLog;
import com.campus.foodsurveillance.service.MlInspectionService;
import com.campus.foodsurveillance.vo.DishSafetyReportVO;
import com.campus.foodsurveillance.vo.ModelMetricsVO;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

/**
 * 机器学习食品安全隐患智能排查与模型监控接口
 */
@Tag(name = "8. 机器学习隐患排查与模型监控", description = "AI 模型性能监控、智能巡检自动分级、多表联查排查记录与商户整改闭环")
@RestController
@RequestMapping("/ml-inspection")
@RequiredArgsConstructor
public class MlInspectionController {

    private final MlInspectionService mlInspectionService;

    @Operation(summary = "智能巡检并写入监管日志", description = "模拟现场抽检或环境温控监测，由内置决策森林自动定级，若检出中高危隐患则自动下发排查工单")
    @PostMapping("/run")
    public Result<DishSafetyReportVO> runInspection(@RequestBody DishCheckDTO dto) {
        if (dto.getDishId() == null) {
            return Result.error(400, "菜品ID不能为空");
        }
        DishSafetyReportVO report = mlInspectionService.inspectAndLog(dto);
        return Result.success("智能隐患排查完成并已建档", report);
    }

    @Operation(summary = "查看机器学习模型指标", description = "获取当前内嵌 Random Forest 决策森林的准确率(87.54%)、宏F1值(82.17%)、树节点数及 13 维特征重要性排行")
    @GetMapping("/model-metrics")
    public Result<ModelMetricsVO> getModelMetrics() {
        return Result.success(mlInspectionService.getModelMetrics());
    }

    @Operation(summary = "查看所有待整改隐患记录", description = "监管部门获取当前状态为 PENDING 的高危/中危未完成整改的食品安全隐患清单")
    @GetMapping("/pending-list")
    public Result<List<HazardInspectionLog>> getPendingList() {
        return Result.success(mlInspectionService.getPendingInspections());
    }

    @Operation(summary = "多表联查：隐患巡检排查记录详情", description = "【多表JOIN】联合隐患记录、食品菜品、餐饮商户三张表，支持按商户ID、整改状态、风险等级及关键字动态组合查询")
    @GetMapping("/detail-list")
    public Result<List<Map<String, Object>>> listInspectionDetails(
            @Parameter(description = "商户档口ID(可选)") @RequestParam(required = false) Long stallId,
            @Parameter(description = "整改状态: PENDING / RECTIFIED / DISMISSED(可选)") @RequestParam(required = false) String status,
            @Parameter(description = "风险等级: HIGH_HAZARD / MEDIUM_RISK / LOW_RISK / SAFE(可选)") @RequestParam(required = false) String level,
            @Parameter(description = "搜索关键字(菜品名/商户名)(可选)") @RequestParam(required = false) String keyword) {
        return mlInspectionService.listInspectionDetails(stallId, status, level, keyword);
    }

    @Operation(summary = "商户提交隐患整改处理反馈", description = "责任商户提交整改措施说明并将状态更新为 RECTIFIED，完成闭环归档")
    @PostMapping("/rectify")
    public Result<Boolean> rectify(@RequestBody Map<String, Object> body) {
        Long id = Long.valueOf(body.get("inspectionId").toString());
        String status = body.getOrDefault("status", "RECTIFIED").toString();
        String remark = body.getOrDefault("remark", "已完成配方整改与温控优化").toString();
        boolean ok = mlInspectionService.updateRectification(id, status, remark);
        return Result.success("整改状态更新成功", ok);
    }
}
