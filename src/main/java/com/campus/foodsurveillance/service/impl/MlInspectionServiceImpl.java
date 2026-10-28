package com.campus.foodsurveillance.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.campus.foodsurveillance.dto.DishCheckDTO;
import com.campus.foodsurveillance.mapper.FoodDishMapper;
import com.campus.foodsurveillance.mapper.HazardInspectionLogMapper;
import com.campus.foodsurveillance.ml.MlInferenceEngine;
import com.campus.foodsurveillance.model.FoodDish;
import com.campus.foodsurveillance.model.HazardInspectionLog;
import com.campus.foodsurveillance.service.CrossHazardDetectionService;
import com.campus.foodsurveillance.service.MlInspectionService;
import com.campus.foodsurveillance.vo.DishSafetyReportVO;
import com.campus.foodsurveillance.vo.ModelMetricsVO;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

@Slf4j
@Service
@RequiredArgsConstructor
public class MlInspectionServiceImpl extends ServiceImpl<HazardInspectionLogMapper, HazardInspectionLog> implements MlInspectionService {

    private final CrossHazardDetectionService crossHazardDetectionService;
    private final FoodDishMapper dishMapper;
    private final MlInferenceEngine mlInferenceEngine;
    private final HazardInspectionLogMapper hazardInspectionLogMapper;
    private final ObjectMapper objectMapper = new ObjectMapper();

    @Override
    public DishSafetyReportVO inspectAndLog(DishCheckDTO dto) {
        DishSafetyReportVO report = crossHazardDetectionService.inspectDish(dto);
        FoodDish dish = dishMapper.selectById(dto.getDishId());

        try {
            String rulesJson = report.getCrossHazardDetails().isEmpty() ? "[]" : objectMapper.writeValueAsString(report.getCrossHazardDetails());
            String predictedLevel = report.getMlPrediction() != null ? report.getMlPrediction().getPredictedLevel() : "SAFE";
            Double confidence = report.getMlPrediction() != null ? report.getMlPrediction().getConfidence() : 0.95;
            Double riskScore = report.getMlPrediction() != null ? report.getMlPrediction().getRiskScore() : 10.0;

            String status = ("HIGH_HAZARD".equals(predictedLevel) || "MEDIUM_RISK".equals(predictedLevel)) ? "PENDING" : "DISMISSED";

            HazardInspectionLog entity = HazardInspectionLog.builder()
                    .dishId(dto.getDishId())
                    .stallId(dish != null ? dish.getStallId() : 1L)
                    .detectedRules(rulesJson)
                    .compositeRiskScore(BigDecimal.valueOf(riskScore))
                    .mlPredictedLevel(predictedLevel)
                    .mlConfidence(BigDecimal.valueOf(confidence))
                    .inspectionStatus(status)
                    .rectificationRemark(status.equals("PENDING") ? "系统自动标记：存在较高交叉隐患风险，需尽快整改排查" : "自动复核安全")
                    .createTime(LocalDateTime.now())
                    .build();
            save(entity);
        } catch (Exception e) {
            log.error("Failed to persist hazard inspection log: {}", e.getMessage());
        }

        return report;
    }

    @Override
    public ModelMetricsVO getModelMetrics() {
        return mlInferenceEngine.getModelMetrics();
    }

    @Override
    public List<HazardInspectionLog> getPendingInspections() {
        return list(new LambdaQueryWrapper<HazardInspectionLog>()
                .eq(HazardInspectionLog::getInspectionStatus, "PENDING")
                .orderByDesc(HazardInspectionLog::getCreateTime));
    }

    @Override
    public boolean updateRectification(Long inspectionId, String status, String remark) {
        HazardInspectionLog logItem = getById(inspectionId);
        if (logItem == null) {
            throw new RuntimeException("巡检记录不存在: " + inspectionId);
        }
        logItem.setInspectionStatus(status);
        logItem.setRectificationRemark(remark);
        return updateById(logItem);
    }

    @Override
    public com.campus.foodsurveillance.common.Result<List<Map<String, Object>>> listInspectionDetails(Long stallId, String status, String level, String keyword) {
        List<Map<String, Object>> list = hazardInspectionLogMapper.listInspectionDetails(stallId, status, level, keyword);
        return com.campus.foodsurveillance.common.Result.success(list);
    }
}
