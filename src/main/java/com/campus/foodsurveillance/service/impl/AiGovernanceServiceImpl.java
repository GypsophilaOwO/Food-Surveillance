package com.campus.foodsurveillance.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.dto.AiPolicyUpdateDTO;
import com.campus.foodsurveillance.dto.AiReviewSubmitDTO;
import com.campus.foodsurveillance.dto.BatchRiskScanDTO;
import com.campus.foodsurveillance.dto.DishCheckDTO;
import com.campus.foodsurveillance.exception.AccessDeniedException;
import com.campus.foodsurveillance.exception.ResourceNotFoundException;
import com.campus.foodsurveillance.exception.ReviewConflictException;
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
import com.campus.foodsurveillance.vo.ReviewQueuePageVO;
import com.campus.foodsurveillance.vo.ReviewLearningVO;
import jakarta.annotation.PostConstruct;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.transaction.annotation.Isolation;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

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
import java.util.Optional;
import java.util.Set;

@Slf4j
@Service
public class AiGovernanceServiceImpl implements AiGovernanceService {

    public static final String POLICY_CACHE_KEY = "ai:governance:policy";
    public static final String ANALYTICS_CACHE_PREFIX = "ai:governance:analytics:v250:2";
    private static final Set<String> VALID_MODES = Set.of("CAMPUS_STRICT", "BALANCED", "RELAXED_PILOT", "CUSTOM");
    private static final Set<String> VALID_VERDICTS = Set.of("ACCURATE", "FALSE_POSITIVE", "FALSE_NEGATIVE");
    private static final List<String> VALID_LEVELS = List.of("SAFE", "LOW_RISK", "MEDIUM_RISK", "HIGH_HAZARD");
    private static final Set<String> VALID_REVIEW_FILTERS = Set.of(
            "REVIEW_REQUIRED", "UNREVIEWED", "REVIEWED", "CORRECTED", "ACCURATE", "FALSE_POSITIVE", "FALSE_NEGATIVE");

    private final AiPolicyConfigMapper policyMapper;
    private final AiReviewFeedbackMapper feedbackMapper;
    private final HazardInspectionLogMapper inspectionLogMapper;
    private final FoodDishMapper dishMapper;
    private final CanteenStallMapper stallMapper;
    private final UserMapper userMapper;
    private final CrossHazardDetectionService crossHazardDetectionService;
    private final MlInferenceEngine mlInferenceEngine;
    private final RedisUtil redisUtil;
    private final InspectionWorkflow workflow;
    private final SmartSearchService smartSearchService;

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
                userMapper, crossHazardDetectionService, mlInferenceEngine, redisUtil,
                new InspectionWorkflow(inspectionLogMapper, stallMapper, redisUtil, eventPublisher), null);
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
            InspectionWorkflow workflow,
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
        this.workflow = workflow;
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
        if (cached instanceof Map<?, ?> map && map.containsKey("demoInspections")) {
            return (Map<String, Object>) map;
        }

        AiPolicyConfig policy = getActivePolicy();
        List<Map<String, Object>> topIngredients = feedbackMapper.selectTopRiskIngredients(normDomain, 8);
        List<Map<String, Object>> stallRanking = feedbackMapper.selectStallRiskRanking(normDomain, 8, false);
        Map<String, Object> overviewCounts = normDomain == null
                ? inspectionLogMapper.selectOverviewCounts()
                : inspectionLogMapper.selectOverviewCountsByDomain(normDomain);
        Map<String, Object> fbSummary = feedbackMapper.selectFeedbackSummary(normDomain);
        long uncertainQueueCount = feedbackMapper.countUncertainInspections(
                normDomain,
                policy.getReviewConfidenceFloor() != null ? policy.getReviewConfidenceFloor() : BigDecimal.valueOf(0.78)
        );

        Map<String, Object> feedbackStats = feedbackStats(fbSummary, uncertainQueueCount);

        Map<String, Object> clinicalTagExposure = feedbackMapper.selectClinicalTagExposure(normDomain);
        List<Map<String, Object>> stallCcpExposure = feedbackMapper.selectStallCcpExposure(normDomain, 6);

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("dataDomain", normDomain != null ? normDomain : "ALL");
        payload.put("activePolicy", policy);
        payload.put("topRiskIngredients", topIngredients != null ? topIngredients : Collections.emptyList());
        payload.put("stallRiskRanking", stallRanking != null ? stallRanking : Collections.emptyList());
        payload.put("rectificationFunnel", rectificationFunnel(overviewCounts));
        payload.put("demoInspections", demoInspections(normDomain));
        payload.put("feedbackStats", feedbackStats);
        payload.put("clinicalTagExposure", clinicalTagExposure != null ? clinicalTagExposure : Collections.emptyMap());
        payload.put("stallCcpExposure", stallCcpExposure != null ? stallCcpExposure : Collections.emptyList());

        redisUtil.set(cacheKey, payload, 60);
        return payload;
    }

    private static Map<String, Object> rectificationFunnel(Map<String, Object> overviewCounts) {
        long totalInsp = toLong(overviewCounts != null ? overviewCounts.get("totalInspections") : 0);
        long pending = toLong(overviewCounts != null ? overviewCounts.get("pendingInspections") : 0);
        long submitted = toLong(overviewCounts != null ? overviewCounts.get("submittedCount") : 0);
        long rejected = toLong(overviewCounts != null ? overviewCounts.get("rejectedCount") : 0);
        long rectified = toLong(overviewCounts != null ? overviewCounts.get("rectifiedCount") : 0);
        long dismissed = toLong(overviewCounts != null ? overviewCounts.get("dismissedCount") : 0);
        long actionableTotal = pending + submitted + rejected + rectified;
        Double closureRate = rate(rectified, actionableTotal);

        Map<String, Object> funnel = new LinkedHashMap<>();
        funnel.put("totalInspections", totalInsp);
        funnel.put("pendingCount", pending);
        funnel.put("submittedCount", submitted);
        funnel.put("rejectedCount", rejected);
        funnel.put("rectifiedCount", rectified);
        funnel.put("dismissedCount", dismissed);
        funnel.put("reviewRequiredCount", toLong(overviewCounts != null ? overviewCounts.get("reviewRequiredCount") : 0));
        funnel.put("closureRate", closureRate);
        return funnel;
    }

    private Map<String, Object> demoInspections(String domain) {
        Map<String, Object> counts = inspectionLogMapper.selectDemoCounts(domain);
        if (counts == null) counts = Map.of();
        Map<String, Object> demo = new LinkedHashMap<>();
        demo.put("source", "DEMO");
        demo.put("levelDistribution", Map.of(
                "SAFE", toLong(counts.get("safeCount")),
                "LOW_RISK", toLong(counts.get("lowRiskCount")),
                "MEDIUM_RISK", toLong(counts.get("mediumRiskCount")),
                "HIGH_HAZARD", toLong(counts.get("highHazardCount"))));
        demo.put("rectificationFunnel", rectificationFunnel(counts));
        demo.put("priorityRows", inspectionLogMapper.selectDemoPriorityRows(domain));
        demo.put("stallRiskRanking", feedbackMapper.selectStallRiskRanking(domain, 8, true));
        return demo;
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
        List<Map<String, Object>> scannedItems = new ArrayList<>();
        int highCount = 0;
        int mediumCount = 0;
        int safeOrLowCount = 0;
        int reviewFlaggedCount = 0;
        int createdOrders = 0;
        int failedOrders = 0;
        int reviewRecords = 0;

        // 先完成全部推理，再逐条提交。推理失败时整批尚未产生副作用。
        List<DishSafetyReportVO> reports = new ArrayList<>();
        Map<String, Object> conditions = InspectionWorkflow.conditions(storageHours, envTemp);
        for (FoodDish dish : dishes) {
            if (autoOrder) {
                var prior = workflow.replay(InspectionWorkflow.Source.BATCH, dto.getRequestId(), dish, conditions);
                if (prior != null) {
                    reports.add(prior.dishReport());
                    continue;
                }
            }
            DishCheckDTO checkDto = new DishCheckDTO();
            checkDto.setDishId(dish.getId());
            checkDto.setCurrentEnvTemp(envTemp);
            checkDto.setCurrentStorageHours(storageHours);
            DishSafetyReportVO report = crossHazardDetectionService.inspectDish(checkDto);
            MlPredictionResultVO pred = report.getMlPrediction();
            pred.setNeedsHumanReview(InspectionWorkflow.needsReview(pred, policy));
            reports.add(report);
        }
        for (int index = 0; index < dishes.size(); index++) {
            FoodDish dish = dishes.get(index);
            DishSafetyReportVO report = reports.get(index);
            MlPredictionResultVO pred = report.getMlPrediction();
            CanteenStall stall = stallMap.get(dish.getStallId());
            Map<String, Object> item = new LinkedHashMap<>();
            boolean workOrderCreated = false;
            if (autoOrder && (report.getInspectionId() != null || InspectionWorkflow.actionable(pred, policy))) {
                try {
                    if (report.getInspectionId() == null) {
                        report = workflow.record(InspectionWorkflow.Source.BATCH, dto.getRequestId(), dish, conditions,
                                report.getCrossHazardDetails(), pred, policy, false,
                                String.format("批量情景扫描（%.1f℃，%.1fh）%s", envTemp, storageHours,
                                        pred.getPredictedLevel()), report).dishReport();
                    }
                    pred = report.getMlPrediction();
                    item.put("inspectionId", report.getInspectionId());
                    item.put("inspectionStatus", report.getInspectionStatus());
                    item.put("effectiveLevel", report.getEffectiveLevel());
                    item.put("deduplicated", report.getDeduplicated());
                    if (!Boolean.TRUE.equals(report.getDeduplicated())) {
                        if (InspectionWorkflow.REVIEW.equals(report.getInspectionStatus())) reviewRecords++;
                        else if ("PENDING".equals(report.getInspectionStatus())) {
                            workOrderCreated = true;
                            createdOrders++;
                        }
                    }
                } catch (RuntimeException ex) {
                    failedOrders++;
                    item.put("workOrderError", ex instanceof IllegalArgumentException
                            ? ex.getMessage() : "建档失败，请核对台账并重试");
                    log.error("批量巡检建档失败: dishId={}", dish.getId(), ex);
                }
            }
            String level = pred.getPredictedLevel();
            double score = pred.getRiskScore();
            Double conf = pred.getConfidence();
            boolean needsReview = report.getInspectionId() == null ? Boolean.TRUE.equals(pred.getNeedsHumanReview())
                    : InspectionWorkflow.REVIEW.equals(report.getInspectionStatus());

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
            item.put("confidence", conf == null ? null : Math.round(conf * 1000.0) / 1000.0);
            item.put("needsHumanReview", needsReview);
            item.put("deltaLogCfu", deltaLogCfu);
            item.put("dangerZoneFlag", dangerZone);
            item.put("crossRuleCount", report.getCrossHazardDetails() != null ? report.getCrossHazardDetails().size() : 0);
            item.put("workOrderCreated", workOrderCreated);
            scannedItems.add(item);
        }

        scannedItems.sort(Comparator.comparingDouble((Map<String, Object> m) -> ((Number) m.get("riskScore")).doubleValue()).reversed());

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("scannedCount", scannedItems.size());
        out.put("highHazardCount", highCount);
        out.put("mediumRiskCount", mediumCount);
        out.put("safeOrLowCount", safeOrLowCount);
        out.put("needsReviewCount", reviewFlaggedCount);
        out.put("createdWorkOrders", createdOrders);
        out.put("reviewRequiredRecords", reviewRecords);
        out.put("failedWorkOrders", failedOrders);
        out.put("envTemp", envTemp);
        out.put("storageHours", storageHours);
        out.put("appliedPolicyMode", policy.getPolicyMode());
        out.put("items", scannedItems);
        return out;
    }

    @Override
    public List<Map<String, Object>> getReviewQueue(String dataDomain, Long stallId, Integer limit) {
        int safeLimit = limit != null ? Math.min(50, Math.max(1, limit)) : 20;
        return reviewScope(dataDomain, stallId, null)
                .map(scope -> feedbackMapper.selectReviewQueue(scope, safeLimit))
                .orElseGet(List::of);
    }

    private static Map<String, Object> feedbackStats(Map<String, Object> raw, long uncertainQueueCount) {
        Map<String, Object> counts = raw == null ? Map.of() : raw;
        long totalReviewed = toLong(counts.get("totalReviewed"));
        long accurateCount = toLong(counts.get("accurateCount"));
        long fpCount = toLong(counts.get("falsePositiveCount"));
        long fnCount = toLong(counts.get("falseNegativeCount"));
        long modelReviewed = toLong(counts.get("modelReviewedCount"));
        long modelAgreement = toLong(counts.get("modelAgreementCount"));
        long ruleReviewed = toLong(counts.get("ruleReviewedCount"));

        Map<String, Object> feedbackStats = new LinkedHashMap<>();
        feedbackStats.put("totalReviewed", totalReviewed);
        feedbackStats.put("accurateCount", accurateCount);
        feedbackStats.put("falsePositiveCount", fpCount);
        feedbackStats.put("falseNegativeCount", fnCount);
        // 保留旧接口的全量复核口径，模型一致率仅使用可核对原始依据的记录。
        feedbackStats.put("acceptanceRate", rate(accurateCount, totalReviewed));
        feedbackStats.put("modelReviewedCount", modelReviewed);
        feedbackStats.put("modelAgreementCount", modelAgreement);
        feedbackStats.put("ruleReviewedCount", ruleReviewed);
        feedbackStats.put("unverifiedReviewedCount", totalReviewed - modelReviewed - ruleReviewed);
        feedbackStats.put("modelAgreementRate", rate(modelAgreement, modelReviewed));
        feedbackStats.put("uncertainQueueCount", uncertainQueueCount);
        return feedbackStats;
    }

    private static ReviewQueuePageVO emptyQueue(long size) {
        Map<String, Object> summary = feedbackStats(null, 0);
        summary.put("scopeTotal", 0L);
        summary.put("reviewRequiredCount", 0L);
        return new ReviewQueuePageVO(List.of(), 0, 1, size, summary);
    }

    // 两个队列入口共用权限和检索范围。无所属档口或检索无结果时，不发起无条件查询。
    private Optional<AiReviewFeedbackMapper.ReviewScope> reviewScope(String dataDomain, Long stallId, String keyword) {
        if (!UserContext.isAdmin() && !"STALL_STAFF".equalsIgnoreCase(UserContext.getCurrentUserRole())) {
            throw new AccessDeniedException("复核队列仅限监管员和档口负责人查看");
        }
        String normDomain = normalizeDomain(dataDomain);
        Long effectiveStallId = stallId;
        if ("STALL_STAFF".equalsIgnoreCase(UserContext.getCurrentUserRole())) {
            effectiveStallId = UserContext.getCurrentStallId();
            if (effectiveStallId == null) {
                return Optional.empty();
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
                return Optional.empty();
            }
            sqlKeyword = null;
        }

        return Optional.of(new AiReviewFeedbackMapper.ReviewScope(
                normDomain, effectiveStallId, floor, sqlKeyword, matchedDishIds, matchedStallIds));
    }

    @Override
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public ReviewQueuePageVO getReviewQueuePage(
            long page,
            long size,
            String dataDomain,
            Long stallId,
            String reviewStatus,
            String keyword) {
        long safePage = Math.max(1L, page);
        long safeSize = Math.min(50L, Math.max(1L, size));
        boolean spot = "SPOT_CHECK".equalsIgnoreCase(reviewStatus == null ? null : reviewStatus.trim());
        if (spot && (!UserContext.isAdmin() || UserContext.getCurrentUserId() == null)) {
            throw new AccessDeniedException("仅监管管理员可抽查未提醒的现场巡检");
        }
        var resolved = reviewScope(dataDomain, stallId, keyword);
        if (spot) {
            long total = resolved.map(feedbackMapper::countSpotChecks).orElse(0L);
            long current = Math.min(safePage, Math.max(1, (total + safeSize - 1) / safeSize));
            List<Map<String, Object>> rows = total == 0 ? List.of() : feedbackMapper.selectSpotChecks(
                    new Page<>(current, safeSize, false), resolved.orElseThrow()).getRecords();
            return new ReviewQueuePageVO(rows, total, current, safeSize, null);
        }
        if (resolved.isEmpty()) return emptyQueue(safeSize);
        var scope = resolved.get();
        String normStatus = null;
        if (reviewStatus != null && !reviewStatus.isBlank()) {
            String up = reviewStatus.trim().toUpperCase(Locale.ROOT);
            if (VALID_REVIEW_FILTERS.contains(up)) {
                normStatus = up;
            }
        }
        var counts = feedbackMapper.selectReviewQueueSummary(scope);
        var summary = feedbackStats(counts, toLong(counts.get("uncertainQueueCount")));
        summary.put("scopeTotal", toLong(counts.get("scopeTotal")));
        summary.put("reviewRequiredCount", toLong(counts.get("reviewRequiredCount")));
        long total = switch (normStatus == null ? "" : normStatus) {
            case "REVIEW_REQUIRED" -> toLong(summary.get("reviewRequiredCount"));
            case "UNREVIEWED" -> toLong(summary.get("uncertainQueueCount"));
            case "REVIEWED" -> toLong(summary.get("totalReviewed"));
            case "ACCURATE" -> toLong(summary.get("accurateCount"));
            case "FALSE_POSITIVE" -> toLong(summary.get("falsePositiveCount"));
            case "FALSE_NEGATIVE" -> toLong(summary.get("falseNegativeCount"));
            case "CORRECTED" -> toLong(summary.get("falsePositiveCount")) + toLong(summary.get("falseNegativeCount"));
            default -> toLong(summary.get("scopeTotal"));
        };
        // 复核后最后一页可能变空。统计已给出总数，避免分页插件再做一次 COUNT。
        long current = Math.min(safePage, Math.max(1, (total + safeSize - 1) / safeSize));
        List<Map<String, Object>> rows = total == 0 ? List.of()
                : feedbackMapper.selectReviewQueuePage(new Page<>(current, safeSize, false), scope, normStatus).getRecords();
        return new ReviewQueuePageVO(rows, total, current, safeSize, summary);
    }

    @Override
    @Transactional(readOnly = true)
    public ReviewLearningVO reviewLearning() {
        Long owner = UserContext.getCurrentUserId();
        if (!UserContext.isAdmin() || owner == null) {
            throw new AccessDeniedException("仅监管管理员可查看反馈学习");
        }
        return ReviewLearning.report(feedbackMapper.selectLearningRows(owner, ReviewLearning.LIMIT + 1));
    }

    @Override
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AiReviewFeedback submitReviewFeedback(AiReviewSubmitDTO dto) {
        Long reviewerId = UserContext.getCurrentUserId();
        if (!UserContext.isAdmin() || reviewerId == null) {
            throw new AccessDeniedException("仅监管管理员(ADMIN)可提交 AI 存疑复核终审与纠偏定案");
        }
        if (dto.getRequestId() == null || !dto.getRequestId().matches("[A-Za-z0-9_-]{8,80}")
                || dto.getExpectedVersion() == null || !dto.getExpectedVersion().matches("[a-f0-9]{64}")) {
            throw new IllegalArgumentException("复核操作号或版本无效，请重新打开证据详情");
        }
        String verdict = dto.getHumanVerdict().trim().toUpperCase(Locale.ROOT);
        String corrected = dto.getCorrectedLevel().trim().toUpperCase(Locale.ROOT);
        if (!VALID_VERDICTS.contains(verdict)) {
            throw new IllegalArgumentException("不支持的人工复核结论: " + dto.getHumanVerdict());
        }
        if (!VALID_LEVELS.contains(corrected)) {
            throw new IllegalArgumentException("不支持的风险等级: " + dto.getCorrectedLevel());
        }

        HazardInspectionLog logItem = inspectionLogMapper.lockForUpdate(dto.getInspectionId());
        if (logItem == null) {
            throw new ResourceNotFoundException("巡检记录不存在: " + dto.getInspectionId());
        }

        if (workflow.isDemo(logItem)) throw new IllegalArgumentException("演示记录不参与正式复核");
        boolean shouldSync = !Boolean.FALSE.equals(dto.getSyncWorkOrder());
        String note = dto.getReviewNote() == null ? "" : dto.getReviewNote().trim();
        String key = InspectionWorkflow.hash(reviewerId + ":" + dto.getRequestId());
        String payload = InspectionWorkflow.hash(InspectionWorkflow.encode(List.of(
                dto.getInspectionId(), dto.getExpectedVersion(), verdict, corrected, note, shouldSync)));
        // 先锁定工单，再读取首次成功回执。重试可能发生在后续其他定案完成之后。
        var prior = inspectionLogMapper.findReviewReceipt(key);
        if (prior != null) {
            if (!payload.equals(prior.payloadHash())) {
                throw new ReviewConflictException("该操作号已用于其他复核内容，请重新核对");
            }
            return InspectionWorkflow.reviewReceipt(prior.responseSnapshot(), logItem.getId(), reviewerId);
        }
        if (!dto.getExpectedVersion().equals(inspectionLogMapper.reviewVersion(dto.getInspectionId()))) {
            throw new ReviewConflictException("工单或复核记录已更新，请刷新证据并重新核对");
        }
        AiReviewFeedback existing = feedbackMapper.selectOne(new LambdaQueryWrapper<AiReviewFeedback>()
                .eq(AiReviewFeedback::getInspectionId, dto.getInspectionId()));
        String original = existing == null ? logItem.getMlPredictedLevel() : existing.getAiPredictedLevel();
        // A legacy row without a prediction cannot establish agreement, a false positive or a false negative.
        if (original == null || !VALID_LEVELS.contains(original)) {
            throw new IllegalArgumentException("缺少有效的原始预测等级，无法比较人工结论，请核对原工单");
        }
        int difference = VALID_LEVELS.indexOf(corrected) - VALID_LEVELS.indexOf(original);
        String expected = difference == 0 ? "ACCURATE" : difference < 0 ? "FALSE_POSITIVE" : "FALSE_NEGATIVE";
        if (!expected.equals(verdict)) throw new IllegalArgumentException("复核结论与实际等级不一致，请重新核对");
        String reviewerName = resolveCurrentOperatorName();
        if (InspectionWorkflow.REVIEW.equals(logItem.getInspectionStatus()) && !shouldSync) {
            throw new IllegalArgumentException("待人工核验的记录必须同步处理巡检结果");
        }
        if (InspectionWorkflow.REVIEW.equals(logItem.getInspectionStatus()) && note.isBlank()) {
            throw new IllegalArgumentException("请填写人工核验依据");
        }

        AiReviewFeedback saved;
        if (existing != null) {
            existing.setHumanVerdict(verdict);
            existing.setCorrectedLevel(corrected);
            existing.setReviewNote(note);
            existing.setReviewerId(reviewerId);
            existing.setReviewerName(reviewerName);
            existing.setCreateTime(LocalDateTime.now());
            if (feedbackMapper.updateById(existing) != 1) throw new IllegalStateException("复核记录更新失败");
            saved = existing;
        } else {
            AiReviewFeedback created = AiReviewFeedback.builder()
                    .inspectionId(logItem.getId())
                    .dishId(logItem.getDishId())
                    .stallId(logItem.getStallId())
                    .aiPredictedLevel(original)
                    .aiRiskScore(logItem.getCompositeRiskScore())
                    .humanVerdict(verdict)
                    .correctedLevel(corrected)
                    .reviewNote(note)
                    .reviewerId(reviewerId)
                    .reviewerName(reviewerName)
                    .createTime(LocalDateTime.now())
                    .build();
            if (feedbackMapper.insert(created) != 1) throw new IllegalStateException("复核记录保存失败");
            saved = created;
        }

        String previousStatus = logItem.getInspectionStatus();
        if (shouldSync) syncWorkOrderAndStallScore(logItem, corrected, note);
        inspectionLogMapper.appendReview(saved, shouldSync, previousStatus, logItem.getInspectionStatus());
        try {
            if (inspectionLogMapper.rememberReview(key, logItem.getId(), payload, InspectionWorkflow.encode(saved)) != 1) {
                throw new IllegalStateException("复核回执未保存，定案已取消");
            }
        } catch (DuplicateKeyException conflict) {
            // 同一操作号在不同工单上同时使用。唯一键冲突时回滚本次的全部写入。
            throw new ReviewConflictException("复核操作号冲突，请重新核对");
        }
        workflow.invalidateCaches();
        log.info("AI复核反馈已记录: inspectionId={}, verdict={}, correctedLevel={}, syncWorkOrder={}, reviewer={}",
                logItem.getId(), verdict, corrected, shouldSync, reviewerName);
        return saved;
    }

    private void syncWorkOrderAndStallScore(HazardInspectionLog row, String corrected, String reviewNote) {
        // 反馈标签相对最初的模型判断。处置必须从上一次实际生效的结果出发。
        String before = row.getInspectionStatus();
        String oldLevel = row.getMlPredictedLevel();
        boolean waiting = InspectionWorkflow.REVIEW.equals(before);
        boolean open = InspectionWorkflow.OPEN.contains(before);
        boolean actionable = "MEDIUM_RISK".equals(corrected) || "HIGH_HAZARD".equals(corrected);
        if (!waiting && !open && !"DISMISSED".equals(before) && !"RECTIFIED".equals(before)) {
            throw new IllegalArgumentException("当前记录状态不支持同步复核");
        }
        // 已整改销号的事实不能因再次提交相同结论而丢失。
        if ("RECTIFIED".equals(before) && actionable) {
            if (corrected.equals(oldLevel)) return;
            throw new IllegalArgumentException("该工单已整改销号，发现新隐患请重新建档");
        }
        String target = actionable ? (open ? before : "PENDING") : "DISMISSED";
        if (corrected.equals(oldLevel) && target.equals(before)) return;
        String prefix = waiting ? "人工核验" : open && !actionable ? "AI复核误报豁免"
                : !open && actionable ? "AI复核漏报转整改" : "AI复核调整";
        String note = reviewNote == null || reviewNote.isBlank() ? "监管人工复核定案" : reviewNote.trim();
        String remark = "[" + prefix + "] 终审确认为" + levelZhLabel(corrected) + "：" + note;
        row.setInspectionStatus(target);
        row.setMlPredictedLevel(corrected);
        row.setRectificationRemark(remark.substring(0, Math.min(500, remark.length())));
        if (inspectionLogMapper.updateById(row) != 1) throw new IllegalStateException("复核联动工单失败");
        workflow.settle(row, before, oldLevel);
        if (open) workflow.resolveBulletin(row);
        if ("HIGH_HAZARD".equals(corrected)) {
            FoodDish dish = dishMapper.selectById(row.getDishId());
            workflow.notifyIfRequired(row, dish == null ? null : dish.getDishName(), getActivePolicy(), true);
        }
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

    private static Double rate(long count, long total) {
        return total > 0 ? Math.round(count * 1000.0 / total) / 1000.0 : null;
    }

    private static long toLong(Object val) {
        return val instanceof Number n ? n.longValue() : 0L;
    }
}
