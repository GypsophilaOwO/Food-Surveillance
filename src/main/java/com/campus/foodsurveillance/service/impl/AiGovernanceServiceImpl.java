package com.campus.foodsurveillance.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.metadata.IPage;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.dto.AiPolicyUpdateDTO;
import com.campus.foodsurveillance.dto.AiReviewSubmitDTO;
import com.campus.foodsurveillance.dto.BatchRiskScanDTO;
import com.campus.foodsurveillance.dto.DishCheckDTO;
import com.campus.foodsurveillance.event.HighRiskInspectionEvent;
import com.campus.foodsurveillance.exception.AccessDeniedException;
import com.campus.foodsurveillance.exception.ResourceNotFoundException;
import com.campus.foodsurveillance.mapper.AiPolicyConfigMapper;
import com.campus.foodsurveillance.mapper.AiReviewFeedbackMapper;
import com.campus.foodsurveillance.mapper.CanteenStallMapper;
import com.campus.foodsurveillance.mapper.FoodDishMapper;
import com.campus.foodsurveillance.mapper.HazardInspectionLogMapper;
import com.campus.foodsurveillance.mapper.UserMapper;
import com.campus.foodsurveillance.ml.MlInferenceEngine;
import com.campus.foodsurveillance.model.AiPolicyConfig;
import com.campus.foodsurveillance.model.AiReviewFeedback;
import com.campus.foodsurveillance.model.CanteenStall;
import com.campus.foodsurveillance.model.FoodDish;
import com.campus.foodsurveillance.model.HazardInspectionLog;
import com.campus.foodsurveillance.model.User;
import com.campus.foodsurveillance.search.SmartSearchService;
import com.campus.foodsurveillance.service.AiGovernanceService;
import com.campus.foodsurveillance.service.CrossHazardDetectionService;
import com.campus.foodsurveillance.util.RedisUtil;
import com.campus.foodsurveillance.vo.DishSafetyReportVO;
import com.campus.foodsurveillance.vo.MlPredictionResultVO;
import com.campus.foodsurveillance.vo.PageResultVO;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.annotation.PostConstruct;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.lang.Nullable;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.math.RoundingMode;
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
public class AiGovernanceServiceImpl implements AiGovernanceService {

    public static final String POLICY_CACHE_KEY = "ai:governance:policy";
    public static final String ANALYTICS_CACHE_PREFIX = "ai:governance:analytics:v2";
    private static final Set<String> VALID_MODES = Set.of("CAMPUS_STRICT", "BALANCED", "RELAXED_PILOT", "CUSTOM");
    private static final Set<String> VALID_VERDICTS = Set.of("ACCURATE", "FALSE_POSITIVE", "FALSE_NEGATIVE");
    private static final Set<String> VALID_LEVELS = Set.of("SAFE", "LOW_RISK", "MEDIUM_RISK", "HIGH_HAZARD");
    private static final Set<String> VALID_REVIEW_FILTERS = Set.of(
            "UNREVIEWED", "REVIEWED", "CORRECTED", "ACCURATE", "FALSE_POSITIVE", "FALSE_NEGATIVE");

    private final AiPolicyConfigMapper policyMapper;
    private final AiReviewFeedbackMapper feedbackMapper;
    private final HazardInspectionLogMapper inspectionLogMapper;
    private final FoodDishMapper dishMapper;
    private final CanteenStallMapper stallMapper;
    private final UserMapper userMapper;
    private final CrossHazardDetectionService crossHazardDetectionService;
    private final MlInferenceEngine mlInferenceEngine;
    private final RedisUtil redisUtil;
    private final ApplicationEventPublisher eventPublisher;
    private final SmartSearchService smartSearchService;
    private final ObjectMapper objectMapper = new ObjectMapper();

    public AiGovernanceServiceImpl(
            AiPolicyConfigMapper policyMapper,
            AiReviewFeedbackMapper feedbackMapper,
            HazardInspectionLogMapper inspectionLogMapper,
            FoodDishMapper dishMapper,
            CanteenStallMapper stallMapper,
            UserMapper userMapper,
            CrossHazardDetectionService crossHazardDetectionService,
            MlInferenceEngine mlInferenceEngine,
            RedisUtil redisUtil,
            ApplicationEventPublisher eventPublisher) {
        this(policyMapper, feedbackMapper, inspectionLogMapper, dishMapper, stallMapper,
                userMapper, crossHazardDetectionService, mlInferenceEngine, redisUtil, eventPublisher, null);
    }

    @Autowired
    public AiGovernanceServiceImpl(
            AiPolicyConfigMapper policyMapper,
            AiReviewFeedbackMapper feedbackMapper,
            HazardInspectionLogMapper inspectionLogMapper,
            FoodDishMapper dishMapper,
            CanteenStallMapper stallMapper,
            UserMapper userMapper,
            CrossHazardDetectionService crossHazardDetectionService,
            MlInferenceEngine mlInferenceEngine,
            RedisUtil redisUtil,
            ApplicationEventPublisher eventPublisher,
            @Nullable SmartSearchService smartSearchService) {
        this.policyMapper = policyMapper;
        this.feedbackMapper = feedbackMapper;
        this.inspectionLogMapper = inspectionLogMapper;
        this.dishMapper = dishMapper;
        this.stallMapper = stallMapper;
        this.userMapper = userMapper;
        this.crossHazardDetectionService = crossHazardDetectionService;
        this.mlInferenceEngine = mlInferenceEngine;
        this.redisUtil = redisUtil;
        this.eventPublisher = eventPublisher;
        this.smartSearchService = smartSearchService;
    }

    @PostConstruct
    public void syncEnginePolicyOnStartup() {
        try {
            AiPolicyConfig policy = getActivePolicy();
            mlInferenceEngine.setForceRuleFallback(policy.getForceRuleFallback() != null && policy.getForceRuleFallback() == 1);
        } catch (Exception e) {
            log.debug("启动同步AI策略跳过: {}", e.getMessage());
        }
    }

    public static AiPolicyConfig defaultPolicy() {
        return AiPolicyConfig.builder()
                .id(1L)
                .policyMode("BALANCED")
                .autoBulletinThreshold(BigDecimal.valueOf(80.0))
                .pendingOrderThreshold(BigDecimal.valueOf(55.0))
                .reviewConfidenceFloor(BigDecimal.valueOf(0.780))
                .autoBulletinEnabled(1)
                .forceRuleFallback(0)
                .defaultScanTemp(BigDecimal.valueOf(32.0))
                .defaultScanHours(BigDecimal.valueOf(4.0))
                .updatedBy("system")
                .updateTime(LocalDateTime.now())
                .build();
    }

    @Override
    public AiPolicyConfig getActivePolicy() {
        Object cached = redisUtil.get(POLICY_CACHE_KEY);
        if (cached instanceof AiPolicyConfig cfg) {
            mlInferenceEngine.setForceRuleFallback(cfg.getForceRuleFallback() != null && cfg.getForceRuleFallback() == 1);
            return cfg;
        }
        AiPolicyConfig dbCfg = null;
        try {
            dbCfg = policyMapper.selectById(1L);
        } catch (Exception e) {
            log.warn("读取 sys_ai_policy_config 异常，启用默认均衡策略: {}", e.getMessage());
        }
        AiPolicyConfig resolved = dbCfg != null ? dbCfg : defaultPolicy();
        mlInferenceEngine.setForceRuleFallback(resolved.getForceRuleFallback() != null && resolved.getForceRuleFallback() == 1);
        redisUtil.set(POLICY_CACHE_KEY, resolved, 300);
        return resolved;
    }

    @Override
    public AiPolicyConfig updatePolicy(AiPolicyUpdateDTO dto) {
        String mode = dto.getPolicyMode().trim().toUpperCase(Locale.ROOT);
        if (!VALID_MODES.contains(mode)) {
            throw new IllegalArgumentException("不支持的风控策略模式: " + dto.getPolicyMode());
        }
        if (dto.getPendingOrderThreshold().compareTo(dto.getAutoBulletinThreshold()) > 0) {
            throw new IllegalArgumentException("待整改工单分数线不能高于紧急通告触发分数线");
        }
        int autoBul = (dto.getAutoBulletinEnabled() != null && dto.getAutoBulletinEnabled() == 1) ? 1 : 0;
        int forceRule = (dto.getForceRuleFallback() != null && dto.getForceRuleFallback() == 1) ? 1 : 0;

        String operator = resolveCurrentOperatorName();
        AiPolicyConfig entity = AiPolicyConfig.builder()
                .id(1L)
                .policyMode(mode)
                .autoBulletinThreshold(dto.getAutoBulletinThreshold().setScale(2, RoundingMode.HALF_UP))
                .pendingOrderThreshold(dto.getPendingOrderThreshold().setScale(2, RoundingMode.HALF_UP))
                .reviewConfidenceFloor(dto.getReviewConfidenceFloor().setScale(3, RoundingMode.HALF_UP))
                .autoBulletinEnabled(autoBul)
                .forceRuleFallback(forceRule)
                .defaultScanTemp(dto.getDefaultScanTemp() != null ? dto.getDefaultScanTemp() : BigDecimal.valueOf(32.0))
                .defaultScanHours(dto.getDefaultScanHours() != null ? dto.getDefaultScanHours() : BigDecimal.valueOf(4.0))
                .updatedBy(operator)
                .updateTime(LocalDateTime.now())
                .build();

        if (policyMapper.selectById(1L) == null) {
            policyMapper.insert(entity);
        } else {
            policyMapper.updateById(entity);
        }
        mlInferenceEngine.setForceRuleFallback(forceRule == 1);
        evictGovernanceCaches();
        redisUtil.set(POLICY_CACHE_KEY, entity, 300);
        log.info("AI风控策略已热更新生效: mode={}, bulletinThreshold={}, pendingThreshold={}, forceRule={}, operator={}",
                mode, entity.getAutoBulletinThreshold(), entity.getPendingOrderThreshold(), forceRule, operator);
        return entity;
    }

    @Override
    @SuppressWarnings("unchecked")
    public Map<String, Object> getBusinessAnalytics(String dataDomain) {
        String normDomain = normalizeDomain(dataDomain);
        String cacheKey = ANALYTICS_CACHE_PREFIX + ":" + (normDomain != null ? normDomain : "ALL");
        Object cached = redisUtil.get(cacheKey);
        if (cached instanceof Map<?, ?> map) {
            return (Map<String, Object>) map;
        }

        AiPolicyConfig policy = getActivePolicy();
        List<Map<String, Object>> topIngredients = feedbackMapper.selectTopRiskIngredients(normDomain, 8);
        List<Map<String, Object>> stallRanking = feedbackMapper.selectStallRiskRanking(normDomain, 8);
        Map<String, Object> overviewCounts = normDomain == null
                ? inspectionLogMapper.selectOverviewCounts()
                : inspectionLogMapper.selectOverviewCountsByDomain(normDomain);
        Map<String, Object> fbSummary = feedbackMapper.selectFeedbackSummary(normDomain);
        long uncertainQueueCount = feedbackMapper.countUncertainInspections(
                normDomain,
                policy.getReviewConfidenceFloor() != null ? policy.getReviewConfidenceFloor() : BigDecimal.valueOf(0.78)
        );

        long totalInsp = toLong(overviewCounts != null ? overviewCounts.get("totalInspections") : 0);
        long pending = toLong(overviewCounts != null ? overviewCounts.get("pendingInspections") : 0);
        long submitted = toLong(overviewCounts != null ? overviewCounts.get("submittedCount") : 0);
        long rejected = toLong(overviewCounts != null ? overviewCounts.get("rejectedCount") : 0);
        long rectified = toLong(overviewCounts != null ? overviewCounts.get("rectifiedCount") : 0);
        long dismissed = toLong(overviewCounts != null ? overviewCounts.get("dismissedCount") : 0);
        long actionableTotal = pending + submitted + rejected + rectified;
        double closureRate = actionableTotal > 0 ? Math.round((rectified * 1000.0) / actionableTotal) / 1000.0 : 1.0;

        Map<String, Object> funnel = new LinkedHashMap<>();
        funnel.put("totalInspections", totalInsp);
        funnel.put("pendingCount", pending);
        funnel.put("submittedCount", submitted);
        funnel.put("rejectedCount", rejected);
        funnel.put("rectifiedCount", rectified);
        funnel.put("dismissedCount", dismissed);
        funnel.put("closureRate", closureRate);

        long totalReviewed = toLong(fbSummary != null ? fbSummary.get("totalReviewed") : 0);
        long accurateCount = toLong(fbSummary != null ? fbSummary.get("accurateCount") : 0);
        long fpCount = toLong(fbSummary != null ? fbSummary.get("falsePositiveCount") : 0);
        long fnCount = toLong(fbSummary != null ? fbSummary.get("falseNegativeCount") : 0);
        double acceptanceRate = totalReviewed > 0
                ? Math.round((accurateCount * 1000.0) / totalReviewed) / 1000.0
                : 1.0;

        Map<String, Object> feedbackStats = new LinkedHashMap<>();
        feedbackStats.put("totalReviewed", totalReviewed);
        feedbackStats.put("accurateCount", accurateCount);
        feedbackStats.put("falsePositiveCount", fpCount);
        feedbackStats.put("falseNegativeCount", fnCount);
        feedbackStats.put("acceptanceRate", acceptanceRate);
        feedbackStats.put("uncertainQueueCount", uncertainQueueCount);

        Map<String, Object> clinicalTagExposure = feedbackMapper.selectClinicalTagExposure(normDomain);
        List<Map<String, Object>> stallCcpExposure = feedbackMapper.selectStallCcpExposure(normDomain, 6);

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("dataDomain", normDomain != null ? normDomain : "ALL");
        payload.put("activePolicy", policy);
        payload.put("topRiskIngredients", topIngredients != null ? topIngredients : Collections.emptyList());
        payload.put("stallRiskRanking", stallRanking != null ? stallRanking : Collections.emptyList());
        payload.put("rectificationFunnel", funnel);
        payload.put("feedbackStats", feedbackStats);
        payload.put("clinicalTagExposure", clinicalTagExposure != null ? clinicalTagExposure : Collections.emptyMap());
        payload.put("stallCcpExposure", stallCcpExposure != null ? stallCcpExposure : Collections.emptyList());

        redisUtil.set(cacheKey, payload, 60);
        return payload;
    }

    @Override
    public Map<String, Object> runScenarioBatchScan(BatchRiskScanDTO dto) {
        String currentRole = UserContext.getCurrentUserRole();
        Long targetStallId = dto.getStallId();
        if ("STALL_STAFF".equalsIgnoreCase(currentRole)) {
            Long ownStallId = UserContext.getCurrentStallId();
            if (ownStallId == null || (targetStallId != null && !ownStallId.equals(targetStallId))) {
                throw new AccessDeniedException("商户账号仅可对本人所属档口的在售菜品发起批量排雷");
            }
            targetStallId = ownStallId;
        }

        String normDomain = normalizeDomain(dto.getDataDomain());
        int limit = dto.getMaxDishes() != null ? Math.min(60, Math.max(1, dto.getMaxDishes())) : 24;
        double envTemp = dto.getEnvTemp() != null ? dto.getEnvTemp() : 32.0;
        double storageHours = dto.getStorageHours() != null ? dto.getStorageHours() : 4.0;
        boolean autoOrder = Boolean.TRUE.equals(dto.getAutoCreateWorkOrders());

        LambdaQueryWrapper<FoodDish> dishQuery = new LambdaQueryWrapper<FoodDish>()
                .eq(FoodDish::getStatus, 1)
                .orderByAsc(FoodDish::getId)
                .last("LIMIT " + limit);
        if (normDomain != null) {
            dishQuery.eq(FoodDish::getDataDomain, normDomain);
        }
        if (targetStallId != null) {
            dishQuery.eq(FoodDish::getStallId, targetStallId);
        }
        List<FoodDish> dishes = dishMapper.selectList(dishQuery);

        Map<Long, CanteenStall> stallMap = new HashMap<>();
        for (CanteenStall s : stallMapper.selectList(null)) {
            stallMap.put(s.getId(), s);
        }

        AiPolicyConfig policy = getActivePolicy();
        double pendingThreshold = policy.getPendingOrderThreshold() != null
                ? policy.getPendingOrderThreshold().doubleValue() : 55.0;
        double bulletinThreshold = policy.getAutoBulletinThreshold() != null
                ? policy.getAutoBulletinThreshold().doubleValue() : 80.0;
        double confFloor = policy.getReviewConfidenceFloor() != null
                ? policy.getReviewConfidenceFloor().doubleValue() : 0.78;
        boolean bulletinEnabled = policy.getAutoBulletinEnabled() == null || policy.getAutoBulletinEnabled() == 1;

        List<Map<String, Object>> scannedItems = new ArrayList<>();
        int highCount = 0;
        int mediumCount = 0;
        int safeOrLowCount = 0;
        int reviewFlaggedCount = 0;
        int createdOrders = 0;

        for (FoodDish dish : dishes) {
            DishCheckDTO checkDto = new DishCheckDTO();
            checkDto.setDishId(dish.getId());
            checkDto.setCurrentEnvTemp(envTemp);
            checkDto.setCurrentStorageHours(storageHours);

            DishSafetyReportVO report = crossHazardDetectionService.inspectDish(checkDto);
            MlPredictionResultVO pred = report.getMlPrediction();
            String level = pred != null && pred.getPredictedLevel() != null ? pred.getPredictedLevel() : "SAFE";
            double score = pred != null && pred.getRiskScore() != null ? pred.getRiskScore() : 10.0;
            double conf = pred != null && pred.getConfidence() != null ? pred.getConfidence() : 0.92;
            boolean modelNeedsReview = pred != null && Boolean.TRUE.equals(pred.getNeedsHumanReview());
            boolean needsReview = modelNeedsReview || conf < confFloor;

            Double deltaLogCfu = null;
            Boolean dangerZone = null;
            if (pred != null && pred.getMicrobialKinetics() != null) {
                Object dl = pred.getMicrobialKinetics().get("deltaLogCfu");
                if (dl instanceof Number n) {
                    deltaLogCfu = Math.round(n.doubleValue() * 1000.0) / 1000.0;
                }
                Object dz = pred.getMicrobialKinetics().get("dangerZoneFlag");
                if (dz instanceof Boolean b) {
                    dangerZone = b;
                }
            }

            if ("HIGH_HAZARD".equals(level)) {
                highCount++;
            } else if ("MEDIUM_RISK".equals(level)) {
                mediumCount++;
            } else {
                safeOrLowCount++;
            }
            if (needsReview) {
                reviewFlaggedCount++;
            }

            boolean workOrderCreated = false;
            Long createdInspectionId = null;
            boolean triggersPending = "HIGH_HAZARD".equals(level)
                    || "MEDIUM_RISK".equals(level)
                    || score >= pendingThreshold;

            if (autoOrder && triggersPending) {
                long openExisting = inspectionLogMapper.selectCount(new LambdaQueryWrapper<HazardInspectionLog>()
                        .eq(HazardInspectionLog::getDishId, dish.getId())
                        .in(HazardInspectionLog::getInspectionStatus, List.of("PENDING", "SUBMITTED")));
                if (openExisting == 0) {
                    try {
                        String rulesJson = report.getCrossHazardDetails() == null || report.getCrossHazardDetails().isEmpty()
                                ? "[]"
                                : objectMapper.writeValueAsString(report.getCrossHazardDetails());
                        HazardInspectionLog logEntity = HazardInspectionLog.builder()
                                .dishId(dish.getId())
                                .stallId(dish.getStallId())
                                .detectedRules(rulesJson)
                                .compositeRiskScore(BigDecimal.valueOf(score))
                                .mlPredictedLevel(level)
                                .mlConfidence(BigDecimal.valueOf(conf))
                                .inspectionStatus("PENDING")
                                .rectificationRemark(String.format("情景批量排雷(%.1f℃ · %.1fh)自动派单：检出 %s 风险，请核查冷链与留样", envTemp, storageHours, level))
                                .createTime(LocalDateTime.now())
                                .build();
                        inspectionLogMapper.insert(logEntity);
                        double deduct = "HIGH_HAZARD".equals(level) ? -3.0 : -1.5;
                        adjustStallHygieneScore(dish.getStallId(), deduct, "情景批量排雷检出" + level + "待整改隐患");
                        workOrderCreated = true;
                        createdInspectionId = logEntity.getId();
                        createdOrders++;

                        if (bulletinEnabled && ("HIGH_HAZARD".equals(level) || score >= bulletinThreshold)) {
                            eventPublisher.publishEvent(new HighRiskInspectionEvent(
                                    this,
                                    logEntity.getId(),
                                    dish.getId(),
                                    dish.getDishName(),
                                    dish.getStallId(),
                                    level,
                                    score
                            ));
                        }
                    } catch (Exception ex) {
                        log.warn("批量排雷写入工单异常: dishId={}, err={}", dish.getId(), ex.getMessage());
                    }
                }
            }

            CanteenStall stall = stallMap.get(dish.getStallId());
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("dishId", dish.getId());
            item.put("dishName", dish.getDishName());
            item.put("category", dish.getCategory());
            item.put("storageTemp", dish.getStorageTemp());
            item.put("dataDomain", dish.getDataDomain());
            item.put("stallId", dish.getStallId());
            item.put("stallName", stall != null ? stall.getStallName() : ("档口#" + dish.getStallId()));
            item.put("canteenName", stall != null ? stall.getCanteenName() : "");
            item.put("predictedLevel", level);
            item.put("riskScore", Math.round(score * 10.0) / 10.0);
            item.put("confidence", Math.round(conf * 1000.0) / 1000.0);
            item.put("needsHumanReview", needsReview);
            item.put("deltaLogCfu", deltaLogCfu);
            item.put("dangerZoneFlag", dangerZone);
            item.put("crossRuleCount", report.getCrossHazardDetails() != null ? report.getCrossHazardDetails().size() : 0);
            item.put("workOrderCreated", workOrderCreated);
            item.put("inspectionId", createdInspectionId);
            scannedItems.add(item);
        }

        scannedItems.sort(Comparator.comparingDouble((Map<String, Object> m) -> ((Number) m.get("riskScore")).doubleValue()).reversed());
        if (createdOrders > 0) {
            evictGovernanceCaches();
            evictInspectionAndStallCaches();
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("scannedCount", scannedItems.size());
        out.put("highHazardCount", highCount);
        out.put("mediumRiskCount", mediumCount);
        out.put("safeOrLowCount", safeOrLowCount);
        out.put("needsReviewCount", reviewFlaggedCount);
        out.put("createdWorkOrders", createdOrders);
        out.put("envTemp", envTemp);
        out.put("storageHours", storageHours);
        out.put("appliedPolicyMode", policy.getPolicyMode());
        out.put("items", scannedItems);
        return out;
    }

    @Override
    public List<Map<String, Object>> getReviewQueue(String dataDomain, Long stallId, Integer limit) {
        String normDomain = normalizeDomain(dataDomain);
        Long effectiveStallId = stallId;
        if ("STALL_STAFF".equalsIgnoreCase(UserContext.getCurrentUserRole())) {
            effectiveStallId = UserContext.getCurrentStallId();
        }
        int safeLimit = limit != null ? Math.min(50, Math.max(1, limit)) : 20;
        AiPolicyConfig policy = getActivePolicy();
        BigDecimal floor = policy.getReviewConfidenceFloor() != null
                ? policy.getReviewConfidenceFloor() : BigDecimal.valueOf(0.78);
        return feedbackMapper.selectReviewQueue(normDomain, effectiveStallId, floor, safeLimit);
    }

    @Override
    public PageResultVO<Map<String, Object>> getReviewQueuePage(
            long page,
            long size,
            String dataDomain,
            Long stallId,
            String reviewStatus,
            String keyword) {
        long safePage = Math.max(1L, page);
        long safeSize = Math.min(50L, Math.max(1L, size));
        String normDomain = normalizeDomain(dataDomain);
        Long effectiveStallId = stallId;
        if ("STALL_STAFF".equalsIgnoreCase(UserContext.getCurrentUserRole())) {
            effectiveStallId = UserContext.getCurrentStallId();
        }
        String normStatus = null;
        if (reviewStatus != null && !reviewStatus.isBlank()) {
            String up = reviewStatus.trim().toUpperCase(Locale.ROOT);
            if (VALID_REVIEW_FILTERS.contains(up)) {
                normStatus = up;
            }
        }
        AiPolicyConfig policy = getActivePolicy();
        BigDecimal floor = policy.getReviewConfidenceFloor() != null
                ? policy.getReviewConfidenceFloor() : BigDecimal.valueOf(0.78);

        String sqlKeyword = keyword != null && !keyword.isBlank() ? keyword.trim() : null;
        List<Long> matchedDishIds = null;
        List<Long> matchedStallIds = null;
        if (sqlKeyword != null && smartSearchService != null) {
            matchedDishIds = smartSearchService.matchDishIds(sqlKeyword, normDomain);
            matchedStallIds = smartSearchService.matchStallIds(sqlKeyword, normDomain);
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

        IPage<Map<String, Object>> resultPage = feedbackMapper.selectReviewQueuePage(
                new Page<>(safePage, safeSize),
                normDomain,
                effectiveStallId,
                floor,
                normStatus,
                sqlKeyword,
                matchedDishIds,
                matchedStallIds);
        return PageResultVO.<Map<String, Object>>builder()
                .records(resultPage.getRecords())
                .total(resultPage.getTotal())
                .page(resultPage.getCurrent())
                .size(resultPage.getSize())
                .pages(resultPage.getPages())
                .build();
    }

    @Override
    public AiReviewFeedback submitReviewFeedback(AiReviewSubmitDTO dto) {
        String currentRole = UserContext.getCurrentUserRole();
        if (currentRole != null && !"ADMIN".equalsIgnoreCase(currentRole)) {
            throw new AccessDeniedException("仅监管管理员(ADMIN)可提交 AI 存疑复核终审与纠偏定案");
        }
        String verdict = dto.getHumanVerdict().trim().toUpperCase(Locale.ROOT);
        String corrected = dto.getCorrectedLevel().trim().toUpperCase(Locale.ROOT);
        if (!VALID_VERDICTS.contains(verdict)) {
            throw new IllegalArgumentException("不支持的人工复核结论: " + dto.getHumanVerdict());
        }
        if (!VALID_LEVELS.contains(corrected)) {
            throw new IllegalArgumentException("不支持的风险等级: " + dto.getCorrectedLevel());
        }

        HazardInspectionLog logItem = inspectionLogMapper.selectById(dto.getInspectionId());
        if (logItem == null) {
            throw new ResourceNotFoundException("巡检记录不存在: " + dto.getInspectionId());
        }

        AiReviewFeedback existing = feedbackMapper.selectOne(new LambdaQueryWrapper<AiReviewFeedback>()
                .eq(AiReviewFeedback::getInspectionId, dto.getInspectionId()));
        String reviewerName = resolveCurrentOperatorName();
        Long reviewerId = UserContext.getCurrentUserId();
        boolean shouldSync = dto.getSyncWorkOrder() == null || Boolean.TRUE.equals(dto.getSyncWorkOrder());

        AiReviewFeedback saved;
        if (existing != null) {
            existing.setHumanVerdict(verdict);
            existing.setCorrectedLevel(corrected);
            existing.setReviewNote(dto.getReviewNote());
            existing.setReviewerId(reviewerId);
            existing.setReviewerName(reviewerName);
            existing.setCreateTime(LocalDateTime.now());
            feedbackMapper.updateById(existing);
            saved = existing;
        } else {
            AiReviewFeedback created = AiReviewFeedback.builder()
                    .inspectionId(logItem.getId())
                    .dishId(logItem.getDishId())
                    .stallId(logItem.getStallId())
                    .aiPredictedLevel(logItem.getMlPredictedLevel() != null ? logItem.getMlPredictedLevel() : "SAFE")
                    .aiRiskScore(logItem.getCompositeRiskScore())
                    .humanVerdict(verdict)
                    .correctedLevel(corrected)
                    .reviewNote(dto.getReviewNote())
                    .reviewerId(reviewerId)
                    .reviewerName(reviewerName)
                    .createTime(LocalDateTime.now())
                    .build();
            feedbackMapper.insert(created);
            saved = created;
        }

        if (shouldSync) {
            syncWorkOrderAndStallScore(logItem, verdict, corrected, dto.getReviewNote());
        }
        evictGovernanceCaches();
        log.info("AI复核反馈已记录: inspectionId={}, verdict={}, correctedLevel={}, syncWorkOrder={}, reviewer={}",
                logItem.getId(), verdict, corrected, shouldSync, reviewerName);
        return saved;
    }

    private void syncWorkOrderAndStallScore(
            HazardInspectionLog logItem,
            String verdict,
            String correctedLevel,
            String reviewNote) {
        String currentStatus = logItem.getInspectionStatus() != null
                ? logItem.getInspectionStatus().trim().toUpperCase(Locale.ROOT) : "";
        String noteText = (reviewNote != null && !reviewNote.isBlank()) ? reviewNote.trim() : "监管人工复核定案";

        // 误报偏严且确认实际为安全/低风险 -> 将未结案工单豁免并回补原扣分
        if ("FALSE_POSITIVE".equals(verdict)
                && ("SAFE".equals(correctedLevel) || "LOW_RISK".equals(correctedLevel))
                && ("PENDING".equals(currentStatus) || "SUBMITTED".equals(currentStatus) || "REJECTED".equals(currentStatus))) {
            String remark = "[AI复核误报豁免] 终审确认为" + levelZhLabel(correctedLevel) + "：" + noteText;
            if (remark.length() > 240) {
                remark = remark.substring(0, 237) + "...";
            }
            logItem.setInspectionStatus("DISMISSED");
            logItem.setRectificationRemark(remark);
            inspectionLogMapper.updateById(logItem);

            double restore = "HIGH_HAZARD".equalsIgnoreCase(logItem.getMlPredictedLevel()) ? 3.0
                    : ("MEDIUM_RISK".equalsIgnoreCase(logItem.getMlPredictedLevel()) ? 1.5 : 1.0);
            adjustStallHygieneScore(logItem.getStallId(), restore, "AI误报豁免结案回补卫生分");
            evictInspectionAndStallCaches();
            return;
        }

        // 漏报偏松且确认实际为中/高危 -> 将已豁免工单重新派发为 PENDING 待整改并扣分
        if ("FALSE_NEGATIVE".equals(verdict)
                && ("MEDIUM_RISK".equals(correctedLevel) || "HIGH_HAZARD".equals(correctedLevel))
                && "DISMISSED".equals(currentStatus)) {
            String remark = "[AI复核漏报转整改] 终审补录为" + levelZhLabel(correctedLevel) + "：" + noteText;
            if (remark.length() > 240) {
                remark = remark.substring(0, 237) + "...";
            }
            logItem.setInspectionStatus("PENDING");
            logItem.setRectificationRemark(remark);
            inspectionLogMapper.updateById(logItem);

            double deduct = "HIGH_HAZARD".equals(correctedLevel) ? -3.0 : -1.5;
            adjustStallHygieneScore(logItem.getStallId(), deduct, "AI漏报补录转整改扣分");
            evictInspectionAndStallCaches();

            AiPolicyConfig policy = getActivePolicy();
            boolean bulletinEnabled = policy.getAutoBulletinEnabled() == null || policy.getAutoBulletinEnabled() == 1;
            if (bulletinEnabled && "HIGH_HAZARD".equals(correctedLevel)) {
                FoodDish dish = logItem.getDishId() != null ? dishMapper.selectById(logItem.getDishId()) : null;
                double score = logItem.getCompositeRiskScore() != null
                        ? Math.max(80.0, logItem.getCompositeRiskScore().doubleValue()) : 82.0;
                eventPublisher.publishEvent(new HighRiskInspectionEvent(
                        this,
                        logItem.getId(),
                        logItem.getDishId(),
                        dish != null ? dish.getDishName() : ("菜品#" + logItem.getDishId()),
                        logItem.getStallId(),
                        correctedLevel,
                        score
                ));
            }
        }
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
            log.info("档口卫生评分动态联动更新: stallId={}, {} -> {} ({}), reason={}",
                    stallId, current, nextScore, nextGrade, reason);
        } catch (Exception e) {
            log.warn("档口卫生评分联动更新跳过: stallId={}, error={}", stallId, e.getMessage());
        }
    }

    private void evictInspectionAndStallCaches() {
        redisUtil.delete("inspection:overview:stats");
        redisUtil.delete("inspection:overview:stats:CN");
        redisUtil.delete("inspection:overview:stats:US");
        redisUtil.delete("stall:list");
        redisUtil.delete("stall:list:CN");
        redisUtil.delete("stall:list:US");
    }

    private String levelZhLabel(String level) {
        return switch (level) {
            case "SAFE" -> "安全合格";
            case "LOW_RISK" -> "低度关注";
            case "MEDIUM_RISK" -> "中度隐患";
            case "HIGH_HAZARD" -> "高危警报";
            default -> level;
        };
    }

    private String resolveCurrentOperatorName() {
        Long uid = UserContext.getCurrentUserId();
        if (uid != null) {
            try {
                User u = userMapper.selectById(uid);
                if (u != null && u.getUsername() != null) {
                    return u.getUsername();
                }
            } catch (Exception ignored) {
            }
        }
        return "admin";
    }

    private void evictGovernanceCaches() {
        redisUtil.delete(POLICY_CACHE_KEY);
        redisUtil.delete(ANALYTICS_CACHE_PREFIX + ":ALL");
        redisUtil.delete(ANALYTICS_CACHE_PREFIX + ":CN");
        redisUtil.delete(ANALYTICS_CACHE_PREFIX + ":US");
    }

    private String normalizeDomain(String dataDomain) {
        if (dataDomain == null || dataDomain.isBlank()) {
            return null;
        }
        String up = dataDomain.trim().toUpperCase(Locale.ROOT);
        return ("CN".equals(up) || "US".equals(up)) ? up : null;
    }

    private long toLong(Object val) {
        return val instanceof Number n ? n.longValue() : 0L;
    }
}
