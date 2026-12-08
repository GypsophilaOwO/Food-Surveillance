package com.campus.foodsurveillance.service.impl;

import com.baomidou.mybatisplus.core.metadata.IPage;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.campus.foodsurveillance.event.HighRiskInspectionEvent;
import com.campus.foodsurveillance.vo.PageResultVO;
import org.springframework.context.ApplicationEventPublisher;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.dto.DishCheckDTO;
import com.campus.foodsurveillance.dto.StallInspectionCheckDTO;
import com.campus.foodsurveillance.exception.AccessDeniedException;
import com.campus.foodsurveillance.exception.ResourceNotFoundException;
import com.campus.foodsurveillance.mapper.AiPolicyConfigMapper;
import com.campus.foodsurveillance.mapper.CanteenStallMapper;
import com.campus.foodsurveillance.mapper.FoodDishMapper;
import com.campus.foodsurveillance.mapper.HazardInspectionLogMapper;
import com.campus.foodsurveillance.ml.MlInferenceEngine;
import com.campus.foodsurveillance.model.AiPolicyConfig;
import com.campus.foodsurveillance.model.CanteenStall;
import com.campus.foodsurveillance.model.FoodDish;
import com.campus.foodsurveillance.model.HazardInspectionLog;
import com.campus.foodsurveillance.service.CrossHazardDetectionService;
import com.campus.foodsurveillance.service.MlInspectionService;
import com.campus.foodsurveillance.util.RedisUtil;
import com.campus.foodsurveillance.vo.DishSafetyReportVO;
import com.campus.foodsurveillance.vo.MlPredictionResultVO;
import com.campus.foodsurveillance.vo.ModelMetricsVO;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

@Slf4j
@Service
@RequiredArgsConstructor
public class MlInspectionServiceImpl extends ServiceImpl<HazardInspectionLogMapper, HazardInspectionLog> implements MlInspectionService {

    private static final String OVERVIEW_STATS_CACHE_KEY = "inspection:overview:stats";

    private final CrossHazardDetectionService crossHazardDetectionService;
    private final FoodDishMapper dishMapper;
    private final CanteenStallMapper stallMapper;
    private final MlInferenceEngine mlInferenceEngine;
    private final HazardInspectionLogMapper hazardInspectionLogMapper;
    private final RedisUtil redisUtil;
    private final ApplicationEventPublisher eventPublisher;
    private final AiPolicyConfigMapper aiPolicyConfigMapper;
    private final ObjectMapper objectMapper = new ObjectMapper();

    @Override
    public DishSafetyReportVO inspectAndLog(DishCheckDTO dto) {
        log.info("开始机器学习智能巡检: dishId={}", dto.getDishId());
        FoodDish dish = dishMapper.selectById(dto.getDishId());
        if ("STALL_STAFF".equalsIgnoreCase(UserContext.getCurrentUserRole())
                && (dish == null || !UserContext.canManageStall(dish.getStallId()))) {
            throw new AccessDeniedException("商户账号仅可对本人所属档口的菜品发起巡检");
        }
        DishSafetyReportVO report = crossHazardDetectionService.inspectDish(dto);

        try {
            String rulesJson = report.getCrossHazardDetails().isEmpty() ? "[]" : objectMapper.writeValueAsString(report.getCrossHazardDetails());
            String predictedLevel = report.getMlPrediction() != null ? report.getMlPrediction().getPredictedLevel() : "SAFE";
            Double confidence = report.getMlPrediction() != null ? report.getMlPrediction().getConfidence() : 0.95;
            Double riskScore = report.getMlPrediction() != null ? report.getMlPrediction().getRiskScore() : 10.0;

            AiPolicyConfig policy = resolveCurrentPolicy();
            double pendingThreshold = policy.getPendingOrderThreshold() != null
                    ? policy.getPendingOrderThreshold().doubleValue() : 55.0;
            double bulletinThreshold = policy.getAutoBulletinThreshold() != null
                    ? policy.getAutoBulletinThreshold().doubleValue() : 80.0;
            boolean bulletinEnabled = policy.getAutoBulletinEnabled() == null || policy.getAutoBulletinEnabled() == 1;

            boolean needPending = "HIGH_HAZARD".equals(predictedLevel)
                    || "MEDIUM_RISK".equals(predictedLevel)
                    || riskScore >= pendingThreshold;
            String status = needPending ? "PENDING" : "DISMISSED";

            HazardInspectionLog entity = HazardInspectionLog.builder()
                    .dishId(dto.getDishId())
                    .stallId(dish != null ? dish.getStallId() : 1L)
                    .detectedRules(rulesJson)
                    .compositeRiskScore(BigDecimal.valueOf(riskScore))
                    .mlPredictedLevel(predictedLevel)
                    .mlConfidence(BigDecimal.valueOf(confidence))
                    .inspectionStatus(status)
                    .rectificationRemark(status.equals("PENDING")
                            ? String.format("系统自动标记(策略:%s)：风险分 %.1f 触发待整改排查", policy.getPolicyMode(), riskScore)
                            : "自动复核安全")
                    .createTime(LocalDateTime.now())
                    .build();
            save(entity);
            if ("PENDING".equals(status)) {
                double deduct = "HIGH_HAZARD".equals(predictedLevel) ? -3.0 : -1.5;
                adjustStallHygieneScore(entity.getStallId(), deduct, "检出" + predictedLevel + "待整改隐患");
            }
            evictOverviewStatsCaches();
            log.info("智能巡检记录已保存: dishId={}, level={}, status={}, policyMode={}",
                    dto.getDishId(), predictedLevel, status, policy.getPolicyMode());
            if (bulletinEnabled && ("HIGH_HAZARD".equals(predictedLevel) || riskScore >= bulletinThreshold)) {
                eventPublisher.publishEvent(new HighRiskInspectionEvent(
                        this,
                        entity.getId(),
                        dto.getDishId(),
                        dish != null ? dish.getDishName() : report.getDishName(),
                        entity.getStallId(),
                        predictedLevel,
                        riskScore
                ));
            }
        } catch (Exception e) {
            log.error("保存智能巡检日志失败: dishId={}, error={}", dto.getDishId(), e.getMessage(), e);
        }

        return report;
    }

    @Override
    public MlPredictionResultVO evaluateStallInspection(StallInspectionCheckDTO dto) {
        log.info("执行档口多模态巡检深度评估: stallId={}, facility={}, prevRisk={}",
                dto.getStallId(), dto.getFacilityCategory(), dto.getPrevAvgRiskScore());
        return mlInferenceEngine.predictStallInspection(dto);
    }

    @Override
    public ModelMetricsVO getModelMetrics() {
        log.debug("获取机器学习与 PyTorch 深度学习模型指标");
        return mlInferenceEngine.getModelMetrics();
    }

    @Override
    public Map<String, Object> getDlServiceHealth() {
        return mlInferenceEngine.getDlServiceHealth();
    }

    @Override
    public List<HazardInspectionLog> getPendingInspections() {
        log.info("查询待整改与待复核隐患记录列表");
        return list(new LambdaQueryWrapper<HazardInspectionLog>()
                .in(HazardInspectionLog::getInspectionStatus, List.of("PENDING", "SUBMITTED", "REJECTED"))
                .orderByDesc(HazardInspectionLog::getCreateTime)
                .last("LIMIT 100"));
    }

    @Override
    public boolean updateRectification(Long inspectionId, String status, String remark) {
        String targetStatus = status == null ? "" : status.trim().toUpperCase();
        if (!List.of("SUBMITTED", "RECTIFIED", "REJECTED", "DISMISSED").contains(targetStatus)) {
            throw new IllegalArgumentException("不支持的整改流转状态: " + status);
        }
        log.info("更新隐患整改状态: inspectionId={}, targetStatus={}, operatorRole={}",
                inspectionId, targetStatus, UserContext.getCurrentUserRole());
        HazardInspectionLog logItem = getById(inspectionId);
        if (logItem == null) {
            log.warn("更新整改失败, 巡检记录不存在: inspectionId={}", inspectionId);
            throw new ResourceNotFoundException("巡检记录不存在: " + inspectionId);
        }

        String currentRole = UserContext.getCurrentUserRole();
        if ("STALL_STAFF".equalsIgnoreCase(currentRole)) {
            if (!UserContext.canManageStall(logItem.getStallId())) {
                throw new AccessDeniedException("仅允许操作本人所属档口的隐患整改工单");
            }
            if (!"SUBMITTED".equals(targetStatus)) {
                throw new AccessDeniedException("商户仅可提交整改反馈(SUBMITTED)，最终结案须由监管管理员(ADMIN)复核确认");
            }
            if ("RECTIFIED".equalsIgnoreCase(logItem.getInspectionStatus())
                    || "DISMISSED".equalsIgnoreCase(logItem.getInspectionStatus())) {
                throw new IllegalArgumentException("该巡检工单已复核结案，无需重复提交整改");
            }
        } else if (currentRole != null && !"ADMIN".equalsIgnoreCase(currentRole)) {
            throw new AccessDeniedException("当前角色无权更新隐患整改状态");
        }

        String previousStatus = logItem.getInspectionStatus();
        logItem.setInspectionStatus(targetStatus);
        logItem.setRectificationRemark(remark);
        boolean updated = updateById(logItem);
        if (updated) {
            if ("RECTIFIED".equals(targetStatus) && !"RECTIFIED".equalsIgnoreCase(previousStatus)) {
                double credit = "HIGH_HAZARD".equalsIgnoreCase(logItem.getMlPredictedLevel()) ? 2.0 : 1.5;
                adjustStallHygieneScore(logItem.getStallId(), credit, "隐患整改复核销号回分");
            } else if ("REJECTED".equals(targetStatus) && !"REJECTED".equalsIgnoreCase(previousStatus)) {
                adjustStallHygieneScore(logItem.getStallId(), -1.0, "隐患整改复核驳回扣分");
            }
        }
        evictOverviewStatsCaches();
        log.info("隐患整改状态更新完成: inspectionId={}, status={}, updated={}", inspectionId, targetStatus, updated);
        return updated;
    }

    @Override
    public com.campus.foodsurveillance.common.Result<List<Map<String, Object>>> listInspectionDetails(Long stallId, String status, String level, String keyword) {
        return listInspectionDetails(stallId, status, level, keyword, null);
    }

    @Override
    public com.campus.foodsurveillance.common.Result<List<Map<String, Object>>> listInspectionDetails(Long stallId, String status, String level, String keyword, String dataDomain) {
        String normDomain = normalizeDomain(dataDomain);
        log.info("多表联查隐患巡检记录: stallId={}, status={}, level={}, keyword={}, dataDomain={}", stallId, status, level, keyword, normDomain);
        List<Map<String, Object>> list = hazardInspectionLogMapper.listInspectionDetails(stallId, status, level, keyword, normDomain);
        log.info("多表联查隐患巡检记录完成: 共{}条记录", list.size());
        return com.campus.foodsurveillance.common.Result.success(list);
    }

    @Override
    public PageResultVO<Map<String, Object>> listInspectionDetailsPage(
            long page, long size, Long stallId, String status, String level, String keyword) {
        return listInspectionDetailsPage(page, size, stallId, status, level, keyword, null);
    }

    @Override
    public PageResultVO<Map<String, Object>> listInspectionDetailsPage(
            long page, long size, Long stallId, String status, String level, String keyword, String dataDomain) {
        long safePage = Math.max(1L, page);
        long safeSize = Math.min(50L, Math.max(1L, size));
        String normDomain = normalizeDomain(dataDomain);
        IPage<Map<String, Object>> resultPage = hazardInspectionLogMapper.listInspectionDetailsPage(
                new Page<>(safePage, safeSize), stallId, status, level, keyword, normDomain);
        return PageResultVO.<Map<String, Object>>builder()
                .records(resultPage.getRecords())
                .total(resultPage.getTotal())
                .page(resultPage.getCurrent())
                .size(resultPage.getSize())
                .pages(resultPage.getPages())
                .build();
    }

    @Override
    public Map<String, Object> getOverviewStats() {
        return getOverviewStats(null);
    }

    @Override
    @SuppressWarnings("unchecked")
    public Map<String, Object> getOverviewStats(String dataDomain) {
        String normDomain = normalizeDomain(dataDomain);
        String cacheKey = normDomain == null ? OVERVIEW_STATS_CACHE_KEY : OVERVIEW_STATS_CACHE_KEY + ":" + normDomain;
        Object cached = redisUtil.get(cacheKey);
        if (cached instanceof Map<?, ?> cachedMap) {
            return (Map<String, Object>) cachedMap;
        }
        long totalStalls;
        long excellentStalls;
        long totalDishes;
        Map<String, Object> agg;
        List<Map<String, Object>> recentPending;

        if (normDomain == null) {
            totalStalls = stallMapper.selectCount(null);
            excellentStalls = stallMapper.selectCount(
                    new LambdaQueryWrapper<CanteenStall>().eq(CanteenStall::getSafetyGrade, "A"));
            totalDishes = dishMapper.selectCount(null);
            agg = hazardInspectionLogMapper.selectOverviewCounts();
            recentPending = hazardInspectionLogMapper.selectRecentPendingSummary(6);
        } else {
            totalStalls = stallMapper.selectCount(
                    new LambdaQueryWrapper<CanteenStall>().eq(CanteenStall::getDataDomain, normDomain));
            excellentStalls = stallMapper.selectCount(
                    new LambdaQueryWrapper<CanteenStall>()
                            .eq(CanteenStall::getDataDomain, normDomain)
                            .eq(CanteenStall::getSafetyGrade, "A"));
            totalDishes = dishMapper.selectCount(
                    new LambdaQueryWrapper<FoodDish>().eq(FoodDish::getDataDomain, normDomain));
            agg = hazardInspectionLogMapper.selectOverviewCountsByDomain(normDomain);
            recentPending = hazardInspectionLogMapper.selectRecentPendingSummaryByDomain(normDomain, 6);
        }

        Map<String, Object> dc = hazardInspectionLogMapper.selectDomainBreakdownCounts();
        Map<String, Object> domainCounts = new HashMap<>();
        domainCounts.put("cnStalls", toLong(dc != null ? dc.get("cnStalls") : 0));
        domainCounts.put("usStalls", toLong(dc != null ? dc.get("usStalls") : 0));
        domainCounts.put("cnDishes", toLong(dc != null ? dc.get("cnDishes") : 0));
        domainCounts.put("usDishes", toLong(dc != null ? dc.get("usDishes") : 0));
        domainCounts.put("cnInspections", toLong(dc != null ? dc.get("cnInspections") : 0));
        domainCounts.put("usInspections", toLong(dc != null ? dc.get("usInspections") : 0));

        Map<String, Object> result = new HashMap<>();
        result.put("dataDomain", normDomain != null ? normDomain : "ALL");
        result.put("totalStalls", totalStalls);
        result.put("excellentStalls", excellentStalls);
        result.put("totalDishes", totalDishes);
        result.put("totalInspections", toLong(agg != null ? agg.get("totalInspections") : 0));
        result.put("pendingInspections", toLong(agg != null ? agg.get("pendingInspections") : 0));
        result.put("submittedCount", toLong(agg != null ? agg.get("submittedCount") : 0));
        result.put("rejectedCount", toLong(agg != null ? agg.get("rejectedCount") : 0));
        result.put("rectifiedCount", toLong(agg != null ? agg.get("rectifiedCount") : 0));
        result.put("dismissedCount", toLong(agg != null ? agg.get("dismissedCount") : 0));
        result.put("levelDistribution", Map.of(
                "SAFE", toLong(agg != null ? agg.get("safeCount") : 0),
                "LOW_RISK", toLong(agg != null ? agg.get("lowRiskCount") : 0),
                "MEDIUM_RISK", toLong(agg != null ? agg.get("mediumRiskCount") : 0),
                "HIGH_HAZARD", toLong(agg != null ? agg.get("highHazardCount") : 0)
        ));
        result.put("recentPending", recentPending);
        result.put("domainCounts", domainCounts);
        redisUtil.set(cacheKey, result, 60);
        return result;
    }

    private String normalizeDomain(String dataDomain) {
        if (dataDomain == null || dataDomain.isBlank()) {
            return null;
        }
        String up = dataDomain.trim().toUpperCase();
        return ("CN".equals(up) || "US".equals(up)) ? up : null;
    }

    private void adjustStallHygieneScore(Long stallId, double delta, String reason) {
        if (stallId == null || stallMapper == null) {
            return;
        }
        try {
            CanteenStall stall = stallMapper.selectById(stallId);
            if (stall == null) {
                return;
            }
            double current = stall.getHygieneScore() != null ? stall.getHygieneScore().doubleValue() : 90.0;
            double next = Math.max(60.0, Math.min(99.0, current + delta));
            BigDecimal nextScore = BigDecimal.valueOf(next).setScale(1, RoundingMode.HALF_UP);
            String nextGrade = next >= 90.0 ? "A" : (next >= 80.0 ? "B" : "C");
            stall.setHygieneScore(nextScore);
            stall.setSafetyGrade(nextGrade);
            stallMapper.updateById(stall);
            redisUtil.delete("stall:list");
            redisUtil.delete("stall:list:CN");
            redisUtil.delete("stall:list:US");
            log.info("档口卫生评分已动态联动更新: stallId={}, {} -> {} ({}), reason={}",
                    stallId, current, nextScore, nextGrade, reason);
        } catch (Exception e) {
            log.warn("档口卫生评分联动更新跳过: stallId={}, error={}", stallId, e.getMessage());
        }
    }

    private void evictOverviewStatsCaches() {
        redisUtil.delete(OVERVIEW_STATS_CACHE_KEY);
        redisUtil.delete(OVERVIEW_STATS_CACHE_KEY + ":CN");
        redisUtil.delete(OVERVIEW_STATS_CACHE_KEY + ":US");
        redisUtil.delete("stall:list");
        redisUtil.delete("stall:list:CN");
        redisUtil.delete("stall:list:US");
        redisUtil.delete(AiGovernanceServiceImpl.ANALYTICS_CACHE_PREFIX + ":ALL");
        redisUtil.delete(AiGovernanceServiceImpl.ANALYTICS_CACHE_PREFIX + ":CN");
        redisUtil.delete(AiGovernanceServiceImpl.ANALYTICS_CACHE_PREFIX + ":US");
    }

    private AiPolicyConfig resolveCurrentPolicy() {
        try {
            Object cached = redisUtil.get(AiGovernanceServiceImpl.POLICY_CACHE_KEY);
            if (cached instanceof AiPolicyConfig cfg) {
                return cfg;
            }
            if (aiPolicyConfigMapper != null) {
                AiPolicyConfig dbCfg = aiPolicyConfigMapper.selectById(1L);
                if (dbCfg != null) {
                    redisUtil.set(AiGovernanceServiceImpl.POLICY_CACHE_KEY, dbCfg, 300);
                    return dbCfg;
                }
            }
        } catch (Exception e) {
            log.debug("读取动态AI策略回退默认配置: {}", e.getMessage());
        }
        return AiGovernanceServiceImpl.defaultPolicy();
    }

    private long toLong(Object val) {
        return val instanceof Number n ? n.longValue() : 0L;
    }
}
