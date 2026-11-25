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
        log.info("开始机器学习智能巡检: dishId={}", dto.getDishId());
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
            log.info("智能巡检记录已保存: dishId={}, level={}, status={}", dto.getDishId(), predictedLevel, status);
        } catch (Exception e) {
            log.error("保存智能巡检日志失败: dishId={}, error={}", dto.getDishId(), e.getMessage(), e);
        }

        return report;
    }

    @Override
    public ModelMetricsVO getModelMetrics() {
        log.debug("获取机器学习模型指标");
        return mlInferenceEngine.getModelMetrics();
    }

    @Override
    public List<HazardInspectionLog> getPendingInspections() {
        log.info("查询待整改隐患记录列表");
        return list(new LambdaQueryWrapper<HazardInspectionLog>()
                .eq(HazardInspectionLog::getInspectionStatus, "PENDING")
                .orderByDesc(HazardInspectionLog::getCreateTime));
    }

    @Override
    public boolean updateRectification(Long inspectionId, String status, String remark) {
        log.info("更新隐患整改状态: inspectionId={}, status={}", inspectionId, status);
        HazardInspectionLog logItem = getById(inspectionId);
        if (logItem == null) {
            log.warn("更新整改失败, 巡检记录不存在: inspectionId={}", inspectionId);
            throw new RuntimeException("巡检记录不存在: " + inspectionId);
        }
        logItem.setInspectionStatus(status);
        logItem.setRectificationRemark(remark);
        boolean updated = updateById(logItem);
        log.info("隐患整改状态更新完成: inspectionId={}, status={}, updated={}", inspectionId, status, updated);
        return updated;
    }

    @Override
    public com.campus.foodsurveillance.common.Result<List<Map<String, Object>>> listInspectionDetails(Long stallId, String status, String level, String keyword) {
        log.info("多表联查隐患巡检记录: stallId={}, status={}, level={}, keyword={}", stallId, status, level, keyword);
        List<Map<String, Object>> list = hazardInspectionLogMapper.listInspectionDetails(stallId, status, level, keyword);
        log.info("多表联查隐患巡检记录完成: 共{}条记录", list.size());
        return com.campus.foodsurveillance.common.Result.success(list);
    }
}
