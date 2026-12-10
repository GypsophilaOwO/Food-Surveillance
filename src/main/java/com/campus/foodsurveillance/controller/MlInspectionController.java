package com.campus.foodsurveillance.controller;

import com.campus.foodsurveillance.annotation.RequireRole;
import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.vo.PageResultVO;
import com.campus.foodsurveillance.dto.DishCheckDTO;
import com.campus.foodsurveillance.dto.RectificationDTO;
import com.campus.foodsurveillance.dto.StallInspectionCheckDTO;
import com.campus.foodsurveillance.dto.StallInspectionWorkOrderDTO;
import com.campus.foodsurveillance.model.HazardInspectionLog;
import com.campus.foodsurveillance.service.MlInspectionService;
import com.campus.foodsurveillance.vo.DishSafetyReportVO;
import com.campus.foodsurveillance.vo.MlPredictionResultVO;
import com.campus.foodsurveillance.vo.ModelMetricsVO;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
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

    @Operation(summary = "智能巡检并写入监管日志", description = "仅 ADMIN 或 STALL_STAFF 可发起抽检建档")
    @RequireRole({"ADMIN", "STALL_STAFF"})
    @PostMapping("/run")
    public Result<DishSafetyReportVO> runInspection(@Valid @RequestBody DishCheckDTO dto) {
        if (dto.getDishId() == null) {
            return Result.error(400, "菜品ID不能为空");
        }
        DishSafetyReportVO report = mlInspectionService.inspectAndLog(dto);
        return Result.success("智能隐患排查完成并已建档", report);
    }

    @Operation(summary = "查看机器学习与 PyTorch 深度学习模型指标", description = "获取基于 Open Food Facts 与 NYC/Chicago 真实数据集的多模态 FT-Transformer 准确率、ROC-AUC、训练曲线、混淆矩阵及多模型对比基准")
    @GetMapping("/model-metrics")
    public Result<ModelMetricsVO> getModelMetrics() {
        return Result.success(mlInspectionService.getModelMetrics());
    }

    @Operation(summary = "查看 PyTorch 深度学习推理服务状态", description = "检测 FastAPI PyTorch 微服务在线状态、CUDA GPU 可用性及模型加载情况")
    @GetMapping("/dl-health")
    public Result<Map<String, Object>> getDlHealth() {
        return Result.success(mlInspectionService.getDlServiceHealth());
    }

    @Operation(summary = "档口现场巡检多模态深度评估", description = "结合 NYC + Chicago 官方巡检模型实时预测，并自动匹配命中的后厨 CCP 防控红线（需登录认证）")
    @PostMapping("/evaluate-stall")
    public Result<MlPredictionResultVO> evaluateStall(@Valid @RequestBody StallInspectionCheckDTO dto) {
        return Result.success("档口巡检深度评估完成", mlInspectionService.evaluateStallInspection(dto));
    }

    @Operation(summary = "获取真实档口历史巡检画像", description = "聚合该档口历史巡检次数、高危次数、均分、关键违规率、距上次巡检天数及在售菜品，用于自动填充现场语义研判参数")
    @GetMapping("/stall-profile/{stallId}")
    public Result<Map<String, Object>> getStallProfile(@PathVariable Long stallId) {
        return Result.success(mlInspectionService.getStallInspectionProfile(stallId));
    }

    @Operation(summary = "将现场语义研判结论一键转派为整改巡检工单", description = "仅 ADMIN 或本人档口 STALL_STAFF 可操作；自动写入隐患台账、扣减档口动态卫生分并按策略触发紧急预警通告")
    @RequireRole({"ADMIN", "STALL_STAFF"})
    @PostMapping("/create-from-evaluation")
    public Result<Map<String, Object>> createFromEvaluation(@Valid @RequestBody StallInspectionWorkOrderDTO dto) {
        return Result.success("现场语义研判已成功转派整改工单", mlInspectionService.createWorkOrderFromEvaluation(dto));
    }

    @Operation(summary = "总览聚合统计指标", description = "直接走数据库聚合统计档口/菜品/巡检分布并缓存，支持按 CN/US 数据域筛选")
    @GetMapping("/overview-stats")
    public Result<Map<String, Object>> getOverviewStats(
            @RequestParam(required = false) String dataDomain) {
        return Result.success(mlInspectionService.getOverviewStats(dataDomain));
    }

    @Operation(summary = "查看所有待整改隐患记录", description = "监管部门获取当前状态为 PENDING 的高危/中危未完成整改的食品安全隐患清单")
    @GetMapping("/pending-list")
    public Result<List<HazardInspectionLog>> getPendingList() {
        return Result.success(mlInspectionService.getPendingInspections());
    }

    @Operation(summary = "多表联查：隐患巡检排查记录详情", description = "【多表JOIN】联合隐患记录、食品菜品、餐饮商户三张表，支持按商户ID、整改状态、风险等级、数据域及关键字动态组合查询")
    @GetMapping("/detail-list")
    public Result<List<Map<String, Object>>> listInspectionDetails(
            @Parameter(description = "商户档口ID(可选)") @RequestParam(required = false) Long stallId,
            @Parameter(description = "整改状态: PENDING / RECTIFIED / DISMISSED(可选)") @RequestParam(required = false) String status,
            @Parameter(description = "风险等级: HIGH_HAZARD / MEDIUM_RISK / LOW_RISK / SAFE(可选)") @RequestParam(required = false) String level,
            @Parameter(description = "搜索关键字(菜品名/商户名)(可选)") @RequestParam(required = false) String keyword,
            @Parameter(description = "数据域分区 (CN/US)(可选)") @RequestParam(required = false) String dataDomain) {
        return mlInspectionService.listInspectionDetails(stallId, status, level, keyword, dataDomain);
    }

    @Operation(summary = "真分页多表联查：隐患巡检排查记录", description = "MyBatis-Plus 物理分页查询排查工单")
    @GetMapping("/detail-page")
    public Result<PageResultVO<Map<String, Object>>> pageInspectionDetails(
            @RequestParam(defaultValue = "1") long page,
            @RequestParam(defaultValue = "8") long size,
            @RequestParam(required = false) Long stallId,
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String level,
            @RequestParam(required = false) String keyword,
            @RequestParam(required = false) String dataDomain) {
        return Result.success(mlInspectionService.listInspectionDetailsPage(page, size, stallId, status, level, keyword, dataDomain));
    }

    @Operation(summary = "商户提交隐患整改处理反馈", description = "仅 ADMIN 或 STALL_STAFF 可提交整改与复核")
    @RequireRole({"ADMIN", "STALL_STAFF"})
    @PostMapping("/rectify")
    public Result<Boolean> rectify(@Valid @RequestBody RectificationDTO dto) {
        boolean ok = mlInspectionService.updateRectification(
                dto.getInspectionId(), dto.getStatus(), dto.getRemark());
        return Result.success("整改状态更新成功", ok);
    }
}
