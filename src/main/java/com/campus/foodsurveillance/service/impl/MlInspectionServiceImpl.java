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
import com.campus.foodsurveillance.dto.StallInspectionWorkOrderDTO;
import com.campus.foodsurveillance.exception.AccessDeniedException;
import com.campus.foodsurveillance.exception.ResourceNotFoundException;
import com.campus.foodsurveillance.mapper.AiPolicyConfigMapper;
import com.campus.foodsurveillance.mapper.CanteenStallMapper;
import com.campus.foodsurveillance.mapper.FoodDishMapper;
import com.campus.foodsurveillance.mapper.FoodHazardControlGuideMapper;
import com.campus.foodsurveillance.mapper.HazardInspectionLogMapper;
import com.campus.foodsurveillance.ml.MlInferenceEngine;
import com.campus.foodsurveillance.model.AiPolicyConfig;
import com.campus.foodsurveillance.model.CanteenStall;
import com.campus.foodsurveillance.model.FoodDish;
import com.campus.foodsurveillance.model.FoodHazardControlGuide;
import com.campus.foodsurveillance.model.HazardInspectionLog;
import com.campus.foodsurveillance.search.SmartSearchService;
import com.campus.foodsurveillance.service.CrossHazardDetectionService;
import com.campus.foodsurveillance.service.MlInspectionService;
import com.campus.foodsurveillance.util.RedisUtil;
import com.campus.foodsurveillance.vo.DishSafetyReportVO;
import com.campus.foodsurveillance.vo.MlPredictionResultVO;
import com.campus.foodsurveillance.vo.ModelMetricsVO;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.lang.Nullable;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

@Slf4j
@Service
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
    private final SmartSearchService smartSearchService;
    private final FoodHazardControlGuideMapper foodHazardControlGuideMapper;
    private final ObjectMapper objectMapper = new ObjectMapper();

    private static final Set<String> VALID_LEVELS = Set.of("SAFE", "LOW_RISK", "MEDIUM_RISK", "HIGH_HAZARD");
    private static final List<String> CCP_CONCEPT_KEYWORDS = List.of(
            "生熟", "砧板", "交叉污染", "冷藏", "冷链", "回温", "未煮透", "未熟",
            "泡发", "久泡", "隔夜", "解冻", "生食", "刺身", "生腌", "留样",
            "中心温度", "发芽", "亚硝酸", "组胺", "米酵菌酸", "诺如", "副溶血", "沙门"
    );

    public MlInspectionServiceImpl(
            CrossHazardDetectionService crossHazardDetectionService,
            FoodDishMapper dishMapper,
            CanteenStallMapper stallMapper,
            MlInferenceEngine mlInferenceEngine,
            HazardInspectionLogMapper hazardInspectionLogMapper,
            RedisUtil redisUtil,
            ApplicationEventPublisher eventPublisher,
            AiPolicyConfigMapper aiPolicyConfigMapper) {
        this(crossHazardDetectionService, dishMapper, stallMapper, mlInferenceEngine,
                hazardInspectionLogMapper, redisUtil, eventPublisher, aiPolicyConfigMapper, null, null);
    }

    public MlInspectionServiceImpl(
            CrossHazardDetectionService crossHazardDetectionService,
            FoodDishMapper dishMapper,
            CanteenStallMapper stallMapper,
            MlInferenceEngine mlInferenceEngine,
            HazardInspectionLogMapper hazardInspectionLogMapper,
            RedisUtil redisUtil,
            ApplicationEventPublisher eventPublisher,
            AiPolicyConfigMapper aiPolicyConfigMapper,
            @Nullable SmartSearchService smartSearchService) {
        this(crossHazardDetectionService, dishMapper, stallMapper, mlInferenceEngine,
                hazardInspectionLogMapper, redisUtil, eventPublisher, aiPolicyConfigMapper, smartSearchService, null);
    }

    @Autowired
    public MlInspectionServiceImpl(
            CrossHazardDetectionService crossHazardDetectionService,
            FoodDishMapper dishMapper,
            CanteenStallMapper stallMapper,
            MlInferenceEngine mlInferenceEngine,
            HazardInspectionLogMapper hazardInspectionLogMapper,
            RedisUtil redisUtil,
            ApplicationEventPublisher eventPublisher,
            AiPolicyConfigMapper aiPolicyConfigMapper,
            @Nullable SmartSearchService smartSearchService,
            @Nullable FoodHazardControlGuideMapper foodHazardControlGuideMapper) {
        this.crossHazardDetectionService = crossHazardDetectionService;
        this.dishMapper = dishMapper;
        this.stallMapper = stallMapper;
        this.mlInferenceEngine = mlInferenceEngine;
        this.hazardInspectionLogMapper = hazardInspectionLogMapper;
        this.redisUtil = redisUtil;
        this.eventPublisher = eventPublisher;
        this.aiPolicyConfigMapper = aiPolicyConfigMapper;
        this.smartSearchService = smartSearchService;
        this.foodHazardControlGuideMapper = foodHazardControlGuideMapper;
    }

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
        MlPredictionResultVO result = mlInferenceEngine.predictStallInspection(dto);
        if (result != null) {
            result.setMatchedCcpGuides(matchCcpGuidesForInspection(dto));
        }
        return result;
    }

    @Override
    public Map<String, Object> getStallInspectionProfile(Long stallId) {
        if (stallId == null) {
            throw new IllegalArgumentException("档口ID不能为空");
        }
        if ("STALL_STAFF".equalsIgnoreCase(UserContext.getCurrentUserRole())
                && !UserContext.canManageStall(stallId)) {
            throw new AccessDeniedException("商户账号仅可查看本人所属档口的巡检画像");
        }
        CanteenStall stall = stallMapper.selectById(stallId);
        if (stall == null) {
            throw new ResourceNotFoundException("档口档案不存在: " + stallId);
        }

        List<HazardInspectionLog> logs = hazardInspectionLogMapper.selectList(
                new LambdaQueryWrapper<HazardInspectionLog>()
                        .eq(HazardInspectionLog::getStallId, stallId)
                        .orderByDesc(HazardInspectionLog::getCreateTime));
        if (logs == null) {
            logs = Collections.emptyList();
        }

        int total = logs.size();
        int highCount = 0;
        int criticalCount = 0;
        int openCount = 0;
        double scoreSum = 0.0;
        int scoreSamples = 0;
        LocalDateTime latestTime = null;

        for (HazardInspectionLog logItem : logs) {
            String lvl = logItem.getMlPredictedLevel();
            if ("HIGH_HAZARD".equalsIgnoreCase(lvl)) {
                highCount++;
                criticalCount++;
            } else if ("MEDIUM_RISK".equalsIgnoreCase(lvl)) {
                criticalCount++;
            }
            String st = logItem.getInspectionStatus();
            if ("PENDING".equalsIgnoreCase(st) || "SUBMITTED".equalsIgnoreCase(st) || "REJECTED".equalsIgnoreCase(st)) {
                openCount++;
            }
            if (logItem.getCompositeRiskScore() != null) {
                scoreSum += logItem.getCompositeRiskScore().doubleValue();
                scoreSamples++;
            }
            if (logItem.getCreateTime() != null && (latestTime == null || logItem.getCreateTime().isAfter(latestTime))) {
                latestTime = logItem.getCreateTime();
            }
        }

        double hygiene = stall.getHygieneScore() != null ? stall.getHygieneScore().doubleValue() : 90.0;
        double prevAvgRiskScore = scoreSamples > 0
                ? Math.round((scoreSum / scoreSamples) * 10.0) / 10.0
                : Math.round(Math.max(8.0, Math.min(85.0, 100.0 - hygiene)) * 10.0) / 10.0;
        double prevCriticalRate = total > 0
                ? Math.round(((double) criticalCount / total) * 100.0) / 100.0
                : 0.0;
        int daysSinceLast = latestTime != null
                ? (int) Math.max(0L, Math.min(365L, Duration.between(latestTime, LocalDateTime.now()).toDays()))
                : 30;
        String grade = stall.getSafetyGrade() != null ? stall.getSafetyGrade().trim().toUpperCase(Locale.ROOT) : "B";
        int baselineRiskTier = "A".equals(grade) || hygiene >= 90.0 ? 3 : ("B".equals(grade) || hygiene >= 80.0 ? 2 : 1);

        List<FoodDish> activeDishes = dishMapper.selectList(
                new LambdaQueryWrapper<FoodDish>()
                        .eq(FoodDish::getStallId, stallId)
                        .eq(FoodDish::getStatus, 1)
                        .orderByAsc(FoodDish::getId)
                        .last("LIMIT 30"));
        if (activeDishes == null) {
            activeDishes = Collections.emptyList();
        }
        List<Map<String, Object>> sampleDishes = new ArrayList<>();
        for (FoodDish d : activeDishes) {
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("id", d.getId());
            item.put("dishName", d.getDishName());
            item.put("category", d.getCategory());
            item.put("storageTemp", d.getStorageTemp());
            sampleDishes.add(item);
        }

        Map<String, Object> profile = new LinkedHashMap<>();
        profile.put("stallId", stall.getId());
        profile.put("stallName", stall.getStallName());
        profile.put("canteenName", stall.getCanteenName());
        profile.put("dataDomain", stall.getDataDomain());
        profile.put("hygieneScore", stall.getHygieneScore());
        profile.put("safetyGrade", stall.getSafetyGrade());
        profile.put("facilityCategory", inferFacilityCategory(stall));
        profile.put("baselineRiskTier", baselineRiskTier);
        profile.put("prevInspections", total);
        profile.put("prevHighRiskCount", highCount);
        profile.put("prevAvgRiskScore", prevAvgRiskScore);
        profile.put("prevCriticalRate", prevCriticalRate);
        profile.put("daysSinceLast", daysSinceLast);
        profile.put("openOrderCount", openCount);
        profile.put("activeDishCount", sampleDishes.size());
        profile.put("sampleDishes", sampleDishes);
        return profile;
    }

    @Override
    public Map<String, Object> createWorkOrderFromEvaluation(StallInspectionWorkOrderDTO dto) {
        if (dto == null || dto.getStallId() == null) {
            throw new IllegalArgumentException("责任档口ID不能为空");
        }
        if ("STALL_STAFF".equalsIgnoreCase(UserContext.getCurrentUserRole())
                && !UserContext.canManageStall(dto.getStallId())) {
            throw new AccessDeniedException("商户账号仅可为本人所属档口发起现场整改工单");
        }
        CanteenStall stall = stallMapper.selectById(dto.getStallId());
        if (stall == null) {
            throw new ResourceNotFoundException("档口档案不存在: " + dto.getStallId());
        }

        FoodDish resolvedDish = resolveDishForStallEvaluation(stall, dto.getDishId(), dto.getDishName());
        if (resolvedDish == null) {
            throw new IllegalArgumentException("该档口暂无在售菜品档案，请先在菜品档案中绑定至少一道菜品");
        }

        double riskScore = dto.getRiskScore() != null
                ? Math.max(0.0, Math.min(100.0, dto.getRiskScore()))
                : 65.0;
        double confidence = dto.getConfidence() != null
                ? Math.max(0.0, Math.min(1.0, dto.getConfidence()))
                : 0.85;
        String predictedLevel = dto.getPredictedLevel() != null
                ? dto.getPredictedLevel().trim().toUpperCase(Locale.ROOT)
                : "";
        if (!VALID_LEVELS.contains(predictedLevel)) {
            predictedLevel = riskScore >= 75.0 ? "HIGH_HAZARD"
                    : (riskScore >= 50.0 ? "MEDIUM_RISK"
                    : (riskScore >= 25.0 ? "LOW_RISK" : "SAFE"));
        }

        AiPolicyConfig policy = resolveCurrentPolicy();
        double pendingThreshold = policy.getPendingOrderThreshold() != null
                ? policy.getPendingOrderThreshold().doubleValue() : 55.0;
        double bulletinThreshold = policy.getAutoBulletinThreshold() != null
                ? policy.getAutoBulletinThreshold().doubleValue() : 80.0;
        boolean bulletinEnabled = policy.getAutoBulletinEnabled() == null || policy.getAutoBulletinEnabled() == 1;

        boolean forcePending = dto.getForcePending() == null || dto.getForcePending();
        boolean needPending = forcePending
                || "HIGH_HAZARD".equals(predictedLevel)
                || "MEDIUM_RISK".equals(predictedLevel)
                || riskScore >= pendingThreshold;
        String status = needPending ? "PENDING" : "DISMISSED";

        String rulesJson = "[]";
        try {
            Map<String, Object> ruleEntry = new LinkedHashMap<>();
            ruleEntry.put("ruleName", "现场语义巡检研判");
            ruleEntry.put("source", "ON_SITE_SEMANTIC_EVALUATION");
            ruleEntry.put("dishScene", dto.getDishName() != null && !dto.getDishName().isBlank()
                    ? dto.getDishName().trim() : resolvedDish.getDishName());
            ruleEntry.put("storageTemp", dto.getStorageTemp() != null ? dto.getStorageTemp().trim() : "");
            ruleEntry.put("violationText", dto.getViolationText() != null ? dto.getViolationText().trim() : "");
            if (dto.getExternalHazardCategoryZh() != null && !dto.getExternalHazardCategoryZh().isBlank()) {
                ruleEntry.put("externalHazardCategoryZh", dto.getExternalHazardCategoryZh().trim());
            }
            if (dto.getMatchedGuideCodes() != null && !dto.getMatchedGuideCodes().isEmpty()) {
                ruleEntry.put("matchedCcpGuides", dto.getMatchedGuideCodes());
            }
            rulesJson = objectMapper.writeValueAsString(List.of(ruleEntry));
        } catch (Exception e) {
            log.warn("序列化现场语义研判规则异常: {}", e.getMessage());
        }

        String rawViolation = dto.getViolationText() != null ? dto.getViolationText().trim() : "";
        String scenePrefix = (dto.getDishName() != null && !dto.getDishName().isBlank()
                && !dto.getDishName().trim().equals(resolvedDish.getDishName()))
                ? ("涉及「" + dto.getDishName().trim() + "」：")
                : "";
        String remarkBody = "[现场语义研判转派] " + scenePrefix
                + (rawViolation.isEmpty() ? "现场核查检出食安隐患，请立即整改" : rawViolation);
        if (remarkBody.length() > 240) {
            remarkBody = remarkBody.substring(0, 237) + "...";
        }

        HazardInspectionLog entity = HazardInspectionLog.builder()
                .dishId(resolvedDish.getId())
                .stallId(stall.getId())
                .detectedRules(rulesJson)
                .compositeRiskScore(BigDecimal.valueOf(riskScore).setScale(2, RoundingMode.HALF_UP))
                .mlPredictedLevel(predictedLevel)
                .mlConfidence(BigDecimal.valueOf(confidence).setScale(3, RoundingMode.HALF_UP))
                .inspectionStatus(status)
                .rectificationRemark(remarkBody)
                .createTime(LocalDateTime.now())
                .build();
        save(entity);

        if ("PENDING".equals(status)) {
            double deduct = "HIGH_HAZARD".equals(predictedLevel) ? -3.0
                    : ("MEDIUM_RISK".equals(predictedLevel) ? -1.5 : -1.0);
            adjustStallHygieneScore(stall.getId(), deduct, "现场语义研判转派" + predictedLevel + "整改工单");
        }
        evictOverviewStatsCaches();

        if (bulletinEnabled && ("HIGH_HAZARD".equals(predictedLevel) || riskScore >= bulletinThreshold)) {
            eventPublisher.publishEvent(new HighRiskInspectionEvent(
                    this,
                    entity.getId(),
                    resolvedDish.getId(),
                    resolvedDish.getDishName(),
                    stall.getId(),
                    predictedLevel,
                    riskScore
            ));
        }

        CanteenStall refreshedStall = stallMapper.selectById(stall.getId());
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("inspectionId", entity.getId());
        out.put("stallId", stall.getId());
        out.put("stallName", stall.getStallName());
        out.put("dishId", resolvedDish.getId());
        out.put("dishName", resolvedDish.getDishName());
        out.put("inspectionStatus", status);
        out.put("mlPredictedLevel", predictedLevel);
        out.put("compositeRiskScore", riskScore);
        out.put("updatedHygieneScore", refreshedStall != null ? refreshedStall.getHygieneScore() : stall.getHygieneScore());
        out.put("updatedSafetyGrade", refreshedStall != null ? refreshedStall.getSafetyGrade() : stall.getSafetyGrade());
        log.info("现场语义研判已一键转派工单: inspectionId={}, stallId={}, dishId={}, level={}, status={}",
                entity.getId(), stall.getId(), resolvedDish.getId(), predictedLevel, status);
        return out;
    }

    private FoodDish resolveDishForStallEvaluation(CanteenStall stall, Long dishId, String dishName) {
        if (dishId != null) {
            FoodDish byId = dishMapper.selectById(dishId);
            if (byId != null && stall.getId().equals(byId.getStallId())) {
                return byId;
            }
        }
        if (dishName != null && !dishName.isBlank()) {
            String trimmed = dishName.trim();
            FoodDish exact = dishMapper.selectOne(new LambdaQueryWrapper<FoodDish>()
                    .eq(FoodDish::getStallId, stall.getId())
                    .eq(FoodDish::getDishName, trimmed)
                    .last("LIMIT 1"));
            if (exact != null) {
                return exact;
            }
            if (smartSearchService != null) {
                List<Long> matchedIds = smartSearchService.matchDishIds(trimmed, stall.getDataDomain());
                if (matchedIds != null && !matchedIds.isEmpty()) {
                    FoodDish smartHit = dishMapper.selectOne(new LambdaQueryWrapper<FoodDish>()
                            .eq(FoodDish::getStallId, stall.getId())
                            .in(FoodDish::getId, matchedIds)
                            .orderByDesc(FoodDish::getStatus)
                            .last("LIMIT 1"));
                    if (smartHit != null) {
                        return smartHit;
                    }
                }
            }
        }
        FoodDish firstActive = dishMapper.selectOne(new LambdaQueryWrapper<FoodDish>()
                .eq(FoodDish::getStallId, stall.getId())
                .eq(FoodDish::getStatus, 1)
                .orderByAsc(FoodDish::getId)
                .last("LIMIT 1"));
        if (firstActive != null) {
            return firstActive;
        }
        return dishMapper.selectOne(new LambdaQueryWrapper<FoodDish>()
                .eq(FoodDish::getStallId, stall.getId())
                .orderByAsc(FoodDish::getId)
                .last("LIMIT 1"));
    }

    private String inferFacilityCategory(CanteenStall stall) {
        String text = ((stall.getStallName() != null ? stall.getStallName() : "") + " "
                + (stall.getCanteenName() != null ? stall.getCanteenName() : "")).toLowerCase(Locale.ROOT);
        if (text.contains("茶") || text.contains("饮") || text.contains("咖啡") || text.contains("烘焙")
                || text.contains("甜品") || text.contains("奶") || text.contains("面包")) {
            return "cafe_bakery_drinks";
        }
        if (text.contains("轻食") || text.contains("沙拉") || text.contains("快餐") || text.contains("简餐")
                || text.contains("进口") || text.contains("商超") || text.contains("熟食")) {
            return "fast_food_deli";
        }
        if (text.contains("食堂") || text.contains("校园") || text.contains("高校")) {
            return "school_canteen_institution";
        }
        if (text.contains("川") || text.contains("湘") || text.contains("粤") || text.contains("潮汕")
                || text.contains("面") || text.contains("炒") || text.contains("粥") || text.contains("烧腊")) {
            return "restaurant_asian";
        }
        return "school_canteen_institution";
    }

    private List<FoodHazardControlGuide> matchCcpGuidesForInspection(StallInspectionCheckDTO dto) {
        if (foodHazardControlGuideMapper == null || dto == null) {
            return Collections.emptyList();
        }
        String combined = ((dto.getViolationText() != null ? dto.getViolationText() : "") + " "
                + (dto.getDishName() != null ? dto.getDishName() : "") + " "
                + (dto.getStorageTemp() != null ? dto.getStorageTemp() : "")).toLowerCase(Locale.ROOT).trim();
        if (combined.isEmpty()) {
            return Collections.emptyList();
        }
        List<FoodHazardControlGuide> allGuides;
        try {
            allGuides = foodHazardControlGuideMapper.selectList(null);
        } catch (Exception e) {
            log.debug("查询后厨CCP指南跳过: {}", e.getMessage());
            return Collections.emptyList();
        }
        if (allGuides == null || allGuides.isEmpty()) {
            return Collections.emptyList();
        }

        List<Map.Entry<FoodHazardControlGuide, Integer>> scored = new ArrayList<>();
        for (FoodHazardControlGuide guide : allGuides) {
            int hitScore = 0;
            hitScore += scoreTokenHits(combined, guide.getTriggerKeywords(), 4);
            hitScore += scoreTokenHits(combined, guide.getRiskAgent(), 5);
            hitScore += scoreTokenHits(combined, guide.getHiddenCarriers(), 2);
            String guideContext = ((guide.getTitle() != null ? guide.getTitle() : "") + " "
                    + (guide.getTriggerCondition() != null ? guide.getTriggerCondition() : "") + " "
                    + (guide.getCcpControlMeasure() != null ? guide.getCcpControlMeasure() : "")).toLowerCase(Locale.ROOT);
            for (String concept : CCP_CONCEPT_KEYWORDS) {
                if (combined.contains(concept) && guideContext.contains(concept)) {
                    hitScore += 3;
                }
            }
            if (hitScore >= 3) {
                scored.add(Map.entry(guide, hitScore));
            }
        }

        scored.sort(Comparator
                .<Map.Entry<FoodHazardControlGuide, Integer>>comparingInt(Map.Entry::getValue).reversed()
                .thenComparingInt(e -> severityRank(e.getKey().getSeverity())));
        List<FoodHazardControlGuide> out = new ArrayList<>();
        for (int i = 0; i < Math.min(4, scored.size()); i++) {
            out.add(scored.get(i).getKey());
        }
        return out;
    }

    private int scoreTokenHits(String combinedLower, String rawField, int weight) {
        if (rawField == null || rawField.isBlank()) {
            return 0;
        }
        int total = 0;
        String[] parts = rawField.split("[、,，/;；()（）\\s]+");
        for (String p : parts) {
            String token = p.trim().toLowerCase(Locale.ROOT);
            if (token.length() >= 2 && combinedLower.contains(token)) {
                total += weight;
            }
        }
        return total;
    }

    private int severityRank(String severity) {
        if ("CRITICAL".equalsIgnoreCase(severity)) {
            return 0;
        }
        if ("HIGH".equalsIgnoreCase(severity)) {
            return 1;
        }
        return 2;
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
        String sqlKeyword = keyword;
        List<Long> matchedDishIds = null;
        List<Long> matchedStallIds = null;
        if (keyword != null && !keyword.isBlank() && smartSearchService != null) {
            matchedDishIds = smartSearchService.matchDishIds(keyword.trim(), normDomain);
            matchedStallIds = smartSearchService.matchStallIds(keyword.trim(), normDomain);
            if ((matchedDishIds == null || matchedDishIds.isEmpty())
                    && (matchedStallIds == null || matchedStallIds.isEmpty())) {
                return PageResultVO.<Map<String, Object>>builder()
                        .records(Collections.emptyList())
                        .total(0L)
                        .page(safePage)
                        .size(safeSize)
                        .pages(0L)
                        .build();
            }
            sqlKeyword = null;
        }
        IPage<Map<String, Object>> resultPage = hazardInspectionLogMapper.listInspectionDetailsPage(
                new Page<>(safePage, safeSize), stallId, status, level, sqlKeyword, normDomain,
                matchedDishIds, matchedStallIds);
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
