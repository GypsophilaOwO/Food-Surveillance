package com.campus.foodsurveillance.service.impl;

import com.baomidou.mybatisplus.core.metadata.IPage;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.campus.foodsurveillance.vo.PageResultVO;
import org.springframework.context.ApplicationEventPublisher;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.spring.service.impl.ServiceImpl;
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
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Service;

import org.springframework.transaction.annotation.Transactional;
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
    private final InspectionWorkflow workflow;
    private final AiPolicyConfigMapper aiPolicyConfigMapper;
    private final SmartSearchService smartSearchService;
    private final FoodHazardControlGuideMapper foodHazardControlGuideMapper;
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
        this(crossHazardDetectionService, dishMapper, stallMapper, mlInferenceEngine,
                hazardInspectionLogMapper, redisUtil,
                new InspectionWorkflow(hazardInspectionLogMapper, stallMapper, redisUtil, eventPublisher),
                aiPolicyConfigMapper, smartSearchService, foodHazardControlGuideMapper);
    }

    @Autowired
    public MlInspectionServiceImpl(
            CrossHazardDetectionService crossHazardDetectionService,
            FoodDishMapper dishMapper,
            CanteenStallMapper stallMapper,
            MlInferenceEngine mlInferenceEngine,
            HazardInspectionLogMapper hazardInspectionLogMapper,
            RedisUtil redisUtil,
            InspectionWorkflow workflow,
            AiPolicyConfigMapper aiPolicyConfigMapper,
            @Nullable SmartSearchService smartSearchService,
            @Nullable FoodHazardControlGuideMapper foodHazardControlGuideMapper) {
        this.crossHazardDetectionService = crossHazardDetectionService;
        this.dishMapper = dishMapper;
        this.stallMapper = stallMapper;
        this.mlInferenceEngine = mlInferenceEngine;
        this.hazardInspectionLogMapper = hazardInspectionLogMapper;
        this.redisUtil = redisUtil;
        this.workflow = workflow;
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
        if (dish == null) throw new ResourceNotFoundException("菜品档案不存在: " + dto.getDishId());
        if (!Integer.valueOf(1).equals(dish.getStatus())) {
            throw new IllegalArgumentException("菜品已下架或待审核，请刷新后选择在售菜品");
        }
        var input = InspectionWorkflow.conditions(dto.getCurrentStorageHours(), dto.getCurrentEnvTemp());
        var prior = workflow.replay(InspectionWorkflow.Source.DISH, dto.getRequestId(), dish, input);
        if (prior != null) return prior.dishReport();
        DishSafetyReportVO report = crossHazardDetectionService.inspectDish(dto);
        AiPolicyConfig policy = resolveCurrentPolicy();
        MlPredictionResultVO pred = report.getMlPrediction();
        pred.setNeedsHumanReview(InspectionWorkflow.needsReview(pred, policy));
        InspectionWorkflow.Receipt receipt = workflow.record(InspectionWorkflow.Source.DISH, dto.getRequestId(),
                dish, input, report.getCrossHazardDetails(), pred, policy, false,
                String.format("单菜巡检（策略 %s）风险分 %.1f", policy.getPolicyMode(), pred.getRiskScore()), report);
        return receipt.dishReport();
    }

    @Override
    public MlPredictionResultVO evaluateStallInspection(StallInspectionCheckDTO dto) {
        if ("STALL_STAFF".equalsIgnoreCase(UserContext.getCurrentUserRole())
                && dto.getStallId() != null
                && !UserContext.canManageStall(dto.getStallId())) {
            throw new AccessDeniedException("商户账号仅可对本人所属档口发起现场语义研判");
        }
        log.info("执行档口多模态巡检深度评估: stallId={}, facility={}, prevRisk={}",
                dto.getStallId(), dto.getFacilityCategory(), dto.getPrevAvgRiskScore());
        return evaluate(dto, resolveCurrentPolicy());
    }

    private MlPredictionResultVO evaluate(StallInspectionCheckDTO dto, AiPolicyConfig policy) {
        MlPredictionResultVO result = mlInferenceEngine.predictStallInspection(dto);
        boolean review = InspectionWorkflow.needsReview(result, policy);
        result.setReviewConfidenceFloor(InspectionWorkflow.floor(policy).doubleValue());
        result.setNeedsHumanReview(review);
        result.setMatchedCcpGuides(matchCcpGuidesForInspection(dto));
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

        List<HazardInspectionLog> logs = hazardInspectionLogMapper.profileHistory(stallId);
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
        Long exactActiveDishCount = dishMapper.selectCount(
                new LambdaQueryWrapper<FoodDish>()
                        .eq(FoodDish::getStallId, stallId)
                        .eq(FoodDish::getStatus, 1));
        profile.put("openOrderCount", openCount);
        profile.put("activeDishCount", exactActiveDishCount != null ? exactActiveDishCount.intValue() : sampleDishes.size());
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

        // 新客户端传完整评估输入。旧版仅有现场描述时仍由服务端重算，不把客户端分数当成最终认定。
        StallInspectionCheckDTO evaluation = dto.getEvaluation();
        if (evaluation == null) {
            evaluation = new StallInspectionCheckDTO();
            evaluation.setViolationText(dto.getViolationText());
            evaluation.setDishName(dto.getDishName());
            evaluation.setStorageTemp(dto.getStorageTemp());
        }
        if (evaluation.getStallId() != null && !stall.getId().equals(evaluation.getStallId())) {
            throw new IllegalArgumentException("评估对象与建档档口不一致，请重新评估");
        }
        if (evaluation.getViolationText() == null || evaluation.getViolationText().isBlank()) {
            throw new IllegalArgumentException("请补充现场检查描述后重新评估");
        }
        evaluation.setStallId(stall.getId());
        FoodDish dish = resolveDishForStallEvaluation(stall, dto.getDishId(), evaluation.getDishName());
        if (dish == null) throw new IllegalArgumentException("请选择该档口的在售菜品后再建档");
        if (evaluation.getDishName() == null || evaluation.getDishName().isBlank()) {
            evaluation.setDishName(dish.getDishName());
        } else if (!dish.getDishName().equalsIgnoreCase(evaluation.getDishName().trim())) {
            throw new IllegalArgumentException("评估菜名与关联菜品不一致，请重新选择档口在售菜品");
        }
        var prior = workflow.replay(InspectionWorkflow.Source.ON_SITE, dto.getRequestId(), dish, evaluation);
        if (prior != null) return evaluationReceipt(prior, dish);
        AiPolicyConfig policy = resolveCurrentPolicy();
        MlPredictionResultVO pred = evaluate(evaluation, policy);
        if (Boolean.TRUE.equals(dto.getNeedsHumanReview())) InspectionWorkflow.requireReview(pred, "PREVIEW_REVIEW");
        if (InspectionWorkflow.fallback(dto.getModelArchitecture())) InspectionWorkflow.requireReview(pred, "PREVIEW_FALLBACK");
        if (dto.getPredictedLevel() != null && !dto.getPredictedLevel().equals(pred.getPredictedLevel())) {
            InspectionWorkflow.requireReview(pred, "LEVEL_CHANGED");
        }
        if (dto.getRiskScore() != null && Math.abs(dto.getRiskScore() - pred.getRiskScore()) > 0.05) {
            InspectionWorkflow.requireReview(pred, "SCORE_CHANGED");
        }

        Map<String, Object> rule = new LinkedHashMap<>();
        rule.put("ruleName", "现场语义巡检研判");
        rule.put("source", "ON_SITE_SEMANTIC_EVALUATION");
        rule.put("dishScene", evaluation.getDishName());
        rule.put("storageTemp", evaluation.getStorageTemp());
        rule.put("violationText", evaluation.getViolationText().trim());
        rule.put("externalHazardCategoryZh", pred.getExternalHazardCategoryZh());
        if (pred.getMatchedCcpGuides() != null) {
            rule.put("matchedCcpGuides", pred.getMatchedCcpGuides().stream().map(FoodHazardControlGuide::getHazardCode).toList());
        }
        InspectionWorkflow.Receipt receipt = workflow.record(InspectionWorkflow.Source.ON_SITE, dto.getRequestId(),
                dish, evaluation, List.of(rule), pred, policy, Boolean.TRUE.equals(dto.getForcePending()),
                "[现场语义研判] " + evaluation.getViolationText().trim(), null);
        return evaluationReceipt(receipt, dish);
    }

    private Map<String, Object> evaluationReceipt(InspectionWorkflow.Receipt receipt, FoodDish dish) {
        HazardInspectionLog row = receipt.inspection();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("inspectionId", row.getId());
        out.put("stallId", row.getStallId());
        out.put("stallName", receipt.stall().getStallName());
        out.put("dishId", row.getDishId());
        out.put("dishName", dish.getDishName());
        out.put("inspectionStatus", row.getInspectionStatus());
        out.put("mlPredictedLevel", row.getMlPredictedLevel());
        out.put("compositeRiskScore", row.getCompositeRiskScore());
        out.put("updatedHygieneScore", receipt.stall().getHygieneScore());
        out.put("updatedSafetyGrade", receipt.stall().getSafetyGrade());
        out.put("deduplicated", receipt.deduplicated());
        return out;
    }

    private FoodDish resolveDishForStallEvaluation(CanteenStall stall, Long dishId, String dishName) {
        if (dishId != null) {
            FoodDish byId = dishMapper.selectById(dishId);
            if (byId == null || !stall.getId().equals(byId.getStallId()) || !Integer.valueOf(1).equals(byId.getStatus())) {
                throw new IllegalArgumentException("关联菜品不属于该档口或已下架，请重新选择");
            }
            return byId;
        }
        if (dishName == null || dishName.isBlank()) return null;
        List<FoodDish> matches = dishMapper.selectList(new LambdaQueryWrapper<FoodDish>()
                .eq(FoodDish::getStallId, stall.getId()).eq(FoodDish::getStatus, 1)
                .eq(FoodDish::getDishName, dishName.trim()).last("LIMIT 2"));
        return matches.size() == 1 ? matches.get(0) : null;
    }

    private String inferFacilityCategory(CanteenStall stall) {
        String text = ((stall.getStallName() != null ? stall.getStallName() : "") + " "
                + (stall.getCanteenName() != null ? stall.getCanteenName() : "")).toLowerCase(Locale.ROOT);
        if (text.contains("商超") || text.contains("超市") || text.contains("便利店")) {
            return "grocery_market";
        }
        if (text.contains("茶") || text.contains("饮品") || text.contains("咖啡") || text.contains("烘焙")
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
        if (text.contains("餐厅") || text.contains("饭店") || text.contains("酒楼")) {
            return "restaurant_general";
        }
        return "other";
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
        return hazardInspectionLogMapper.pendingBusinessInspections();
    }

    @Override
    @Transactional
    public boolean updateRectification(Long inspectionId, String status, String remark) {
        String targetStatus = status == null ? "" : status.trim().toUpperCase();
        if (!List.of("SUBMITTED", "RECTIFIED", "REJECTED", "DISMISSED").contains(targetStatus)) {
            throw new IllegalArgumentException("不支持的整改流转状态: " + status);
        }
        log.info("更新隐患整改状态: inspectionId={}, targetStatus={}, operatorRole={}",
                inspectionId, targetStatus, UserContext.getCurrentUserRole());
        HazardInspectionLog logItem = hazardInspectionLogMapper.lockForUpdate(inspectionId);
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

        if (workflow.isDemo(logItem)) {
            throw new IllegalArgumentException("演示记录仅供查看，不参与正式整改及评分");
        }
        String previousStatus = logItem.getInspectionStatus();
        if (InspectionWorkflow.REVIEW.equals(previousStatus)) {
            throw new IllegalArgumentException("该记录需先在 AI 复核台完成核验");
        }
        if (!InspectionWorkflow.OPEN.contains(previousStatus)) {
            if (targetStatus.equals(previousStatus)) return true;
            throw new IllegalArgumentException("已结案记录不能通过整改接口重新开启");
        }
        logItem.setInspectionStatus(targetStatus);
        logItem.setRectificationRemark(remark);
        if (hazardInspectionLogMapper.updateById(logItem) != 1) {
            throw new IllegalStateException("整改状态未更新");
        }
        if (!targetStatus.equals(previousStatus) && !"SUBMITTED".equals(targetStatus)) {
            workflow.settle(logItem, previousStatus, logItem.getMlPredictedLevel());
            if ("RECTIFIED".equals(targetStatus) || "DISMISSED".equals(targetStatus)) workflow.resolveBulletin(logItem);
        }
        workflow.invalidateCaches();
        return true;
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
            long page, long size, Long stallId, String status, String level, String keyword, String dataDomain,
            boolean demo, Long inspectionId) {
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
                matchedDishIds, matchedStallIds, demo, inspectionId);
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
        if (cached instanceof Map<?, ?> cachedMap && Boolean.TRUE.equals(cachedMap.get("demoExcluded"))
                && Boolean.TRUE.equals(cachedMap.get("publicSummary"))) {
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
        result.put("demoInspectionCount", toLong(agg != null ? agg.get("demoInspectionCount") : 0));
        result.put("demoExcluded", true);
        result.put("publicSummary", true);
        result.put("pendingInspections", toLong(agg != null ? agg.get("pendingInspections") : 0));
        result.put("submittedCount", toLong(agg != null ? agg.get("submittedCount") : 0));
        result.put("rejectedCount", toLong(agg != null ? agg.get("rejectedCount") : 0));
        result.put("rectifiedCount", toLong(agg != null ? agg.get("rectifiedCount") : 0));
        result.put("dismissedCount", toLong(agg != null ? agg.get("dismissedCount") : 0));
        result.put("reviewRequiredCount", toLong(agg != null ? agg.get("reviewRequiredCount") : 0));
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
