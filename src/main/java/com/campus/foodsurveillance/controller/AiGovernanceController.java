package com.campus.foodsurveillance.controller;

import com.campus.foodsurveillance.annotation.RequireRole;
import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.dto.AiPolicyUpdateDTO;
import com.campus.foodsurveillance.dto.AiReviewSubmitDTO;
import com.campus.foodsurveillance.dto.BatchRiskScanDTO;
import com.campus.foodsurveillance.model.AiPolicyConfig;
import com.campus.foodsurveillance.model.AiReviewFeedback;
import com.campus.foodsurveillance.service.AiGovernanceService;
import com.campus.foodsurveillance.vo.PageResultVO;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.Map;

@Tag(name = "10. AI风控策略与业务风险治理", description = "全站AI预警阈值热配置、全站风险因子与后厨CCP暴露统计、情景批量排雷与人工复核纠偏闭环")
@RestController
@RequestMapping("/ai-governance")
@RequiredArgsConstructor
public class AiGovernanceController {

    private final AiGovernanceService aiGovernanceService;

    @Operation(summary = "查询当前生效的AI风控策略配置")
    @GetMapping("/policy")
    public Result<AiPolicyConfig> getActivePolicy() {
        return Result.success(aiGovernanceService.getActivePolicy());
    }

    @Operation(summary = "更新全站AI风控策略配置", description = "仅 ADMIN 监管管理员可调整阈值、自动通告与规则容灾开关")
    @RequireRole("ADMIN")
    @PostMapping("/policy")
    public Result<AiPolicyConfig> updatePolicy(@Valid @RequestBody AiPolicyUpdateDTO dto) {
        return Result.success("AI风控策略已更新并实时生效", aiGovernanceService.updatePolicy(dto));
    }

    @Operation(summary = "全站食安风险业务聚合分析", description = "实时统计在售菜单高发风险成分、档口风险暴露排行、临床/药食标签分布、档口后厨CCP红线覆盖、整改闭环漏斗及人机复核采纳率")
    @GetMapping("/analytics")
    public Result<Map<String, Object>> getAnalytics(@RequestParam(required = false) String dataDomain) {
        return Result.success(aiGovernanceService.getBusinessAnalytics(dataDomain));
    }

    @Operation(summary = "环境情景全库在售菜品批量风险排雷", description = "模拟高温断链/常温超时批量扫描在售菜品，支持一键派发待整改工单")
    @RequireRole({"ADMIN", "STALL_STAFF"})
    @PostMapping("/batch-scan")
    public Result<Map<String, Object>> runBatchScan(@Valid @RequestBody BatchRiskScanDTO dto) {
        return Result.success("情景批量风险排雷完成", aiGovernanceService.runScenarioBatchScan(dto));
    }

    @Operation(summary = "查询AI存疑与高危巡检人工复核队列")
    @RequireRole({"ADMIN", "STALL_STAFF"})
    @GetMapping("/review-queue")
    public Result<List<Map<String, Object>>> getReviewQueue(
            @RequestParam(required = false) String dataDomain,
            @RequestParam(required = false) Long stallId,
            @RequestParam(defaultValue = "20") Integer limit) {
        return Result.success(aiGovernanceService.getReviewQueue(dataDomain, stallId, limit));
    }

    @Operation(summary = "真分页多维检索 AI 存疑与高危巡检复核队列", description = "仅 ADMIN 或本人所属档口 STALL_STAFF 可访问；支持智能搜索（菜品/俗称/拼音/档口）、档口筛选、数据域分区与复核状态筛选")
    @RequireRole({"ADMIN", "STALL_STAFF"})
    @GetMapping("/review-queue-page")
    public Result<PageResultVO<Map<String, Object>>> getReviewQueuePage(
            @RequestParam(defaultValue = "1") long page,
            @RequestParam(defaultValue = "10") long size,
            @RequestParam(required = false) String dataDomain,
            @RequestParam(required = false) Long stallId,
            @RequestParam(required = false) String reviewStatus,
            @RequestParam(required = false) String keyword) {
        return Result.success(aiGovernanceService.getReviewQueuePage(
                page, size, dataDomain, stallId, reviewStatus, keyword));
    }

    @Operation(summary = "提交巡检人工复核与纠偏定案", description = "仅 ADMIN。携带本次操作号 requestId 与证据页的 reviewVersion（填入 expectedVersion）。相同操作重试返回首次结果，版本或内容冲突返回 409。")
    @RequireRole("ADMIN")
    @PostMapping("/review-feedback")
    public Result<AiReviewFeedback> submitFeedback(@Valid @RequestBody AiReviewSubmitDTO dto) {
        return Result.success("人工复核定案已归档", aiGovernanceService.submitReviewFeedback(dto));
    }
}
