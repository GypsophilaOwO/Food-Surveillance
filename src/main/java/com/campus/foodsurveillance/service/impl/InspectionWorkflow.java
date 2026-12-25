package com.campus.foodsurveillance.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.event.HighRiskInspectionEvent;
import com.campus.foodsurveillance.event.HighRiskInspectionEventListener.Resolved;
import com.campus.foodsurveillance.exception.ResourceNotFoundException;
import com.campus.foodsurveillance.mapper.CanteenStallMapper;
import com.campus.foodsurveillance.mapper.HazardInspectionLogMapper;
import com.campus.foodsurveillance.model.AiPolicyConfig;
import com.campus.foodsurveillance.model.AiReviewFeedback;
import com.campus.foodsurveillance.model.CanteenStall;
import com.campus.foodsurveillance.model.FoodDish;
import com.campus.foodsurveillance.model.HazardInspectionLog;
import com.campus.foodsurveillance.util.RedisUtil;
import com.campus.foodsurveillance.vo.MlPredictionResultVO;
import com.campus.foodsurveillance.vo.InspectionEvidenceVO.Decision;
import com.campus.foodsurveillance.vo.InspectionEvidenceVO.Policy;
import com.campus.foodsurveillance.vo.DishSafetyReportVO;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import lombok.RequiredArgsConstructor;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.LocalDateTime;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/** 三个巡检入口共用的写入事务，模型推理在事务外完成。 */
@Service
@RequiredArgsConstructor
public class InspectionWorkflow {
    static final String REVIEW = "REVIEW_REQUIRED";
    static final Set<String> OPEN = Set.of("PENDING", "SUBMITTED", "REJECTED");
    private static final Set<String> LEVELS = Set.of("SAFE", "LOW_RISK", "MEDIUM_RISK", "HIGH_HAZARD");
    private static final ObjectMapper JSON = new ObjectMapper().findAndRegisterModules().enable(SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS);

    private final HazardInspectionLogMapper inspections;
    private final CanteenStallMapper stalls;
    private final RedisUtil redis;
    private final ApplicationEventPublisher events;

    public record Recorded(Source source, Long id, Long stallId, String status, BigDecimal before, BigDecimal after) {}

    public enum Source { DISH, ON_SITE, BATCH }

    public record Receipt(HazardInspectionLog inspection, CanteenStall stall,
                          boolean deduplicated, DishSafetyReportVO report) {
        DishSafetyReportVO dishReport() {
            if (report == null) throw new IllegalStateException("未找到单菜报告");
            report.setInspectionId(inspection.getId());
            report.setInspectionStatus(inspection.getInspectionStatus());
            report.setEffectiveLevel(inspection.getMlPredictedLevel());
            report.setDeduplicated(deduplicated);
            return report;
        }
    }

    boolean isDemo(HazardInspectionLog row) {
        return "DEMO".equalsIgnoreCase(row.getInspectionSource())
                || (row.getInspectionSource() == null && inspections.isDemoRecord(row.getId()));
    }

    static Map<String, Object> conditions(Double hours, Double temp) {
        return Map.of("storageHours", hours == null ? 1.5 : hours, "envTemp", temp == null ? 25.0 : temp);
    }

    private static String requestKey(Source source, String requestId, FoodDish dish) {
        if (requestId == null || requestId.isBlank()) return null;
        return hash(source + ":" + UserContext.getCurrentUserId() + ":" + dish.getId() + ":" + requestId.trim());
    }

    // 请求重试先读回执。即使临时模型不可用，也不能用新推理结果替换原检测报告。
    public Receipt replay(Source source, String requestId, FoodDish dish, Object input) {
        String key = requestKey(source, requestId, dish);
        if (key == null) return null;
        HazardInspectionLog previous = lookup(key, dish, hash(encode(input)));
        return previous == null ? null : reuse(previous, stalls.selectById(previous.getStallId()), dish);
    }

    private HazardInspectionLog lookup(String key, FoodDish dish, String payloadHash) {
        var binding = inspections.findReceipt(key);
        HazardInspectionLog row;
        String expected;
        if (binding != null) {
            row = inspections.selectById(binding.inspectionId());
            if (row == null) throw new IllegalStateException("原巡检回执对应的记录不存在");
            expected = binding.payloadHash();
        } else {
            // 兼容 v2.0.1 的单个请求编号。
            row = inspections.selectOne(new LambdaQueryWrapper<HazardInspectionLog>()
                    .eq(HazardInspectionLog::getRequestKey, key));
            if (row == null) return null;
            expected = row.getInputHash();
        }
        if (!payloadHash.equals(expected) || !dish.getStallId().equals(row.getStallId())
                || !dish.getId().equals(row.getDishId())) {
            throw new IllegalArgumentException("请求编号已用于其他巡检内容，请重新发起");
        }
        return row;
    }

    private Receipt reuse(HazardInspectionLog row, CanteenStall stall, FoodDish dish) {
        String snapshot = inspections.reportSnapshot(row.getId());
        DishSafetyReportVO report = null;
        if (snapshot != null) {
            try {
                report = JSON.readValue(snapshot, DishSafetyReportVO.class);
            } catch (JsonProcessingException e) {
                throw new IllegalStateException("原巡检报告无法读取，请在台账核对", e);
            }
        } else if (!"ON_SITE".equals(row.getInspectionSource())) {
            // 旧单没有图表快照，只展示有记录的字段，不能拼接本次预测。
            report = DishSafetyReportVO.builder().dishId(row.getDishId()).dishName(dish.getDishName())
                    .stallName(stall.getStallName()).crossHazardDetails(List.of())
                    .overallSuggestion("历史台账仅保留原有分级和分数，完整报告未存档。")
                    .mlPrediction(MlPredictionResultVO.builder().predictedLevel(row.getMlPredictedLevel())
                            .riskScore(row.getCompositeRiskScore().doubleValue())
                            .confidence(row.getMlConfidence() == null ? null : row.getMlConfidence().doubleValue())
                            .needsHumanReview(REVIEW.equals(row.getInspectionStatus())).build()).build();
        }
        return new Receipt(row, stall, true, report);
    }

    // 请求摘要仅校验入参，证据摘要还反映工艺、配方、命中规则和模型来源。
    private String fingerprint(FoodDish dish, Object input, List<?> rules, MlPredictionResultVO pred,
                               Decision decision, DishSafetyReportVO report) {
        List<String> ruleKeys = rules == null ? List.of() : rules.stream().map(InspectionWorkflow::encode).sorted().toList();
        return hash(encode(Map.of("input", input, "dish", dish,
                "recipe", inspections.recipeEvidence(dish.getId()), "rules", ruleKeys,
                "model", String.valueOf(pred.getModelArchitecture()), "decision", decision,
                "confidence", String.valueOf(pred.getConfidence()), "score", pred.getRiskScore(),
                "reportInput", report == null ? "" : encode(report.getRecipeInput()))));
    }

    private static final Set<String> MODEL_REASONS = Set.of("MULTIPLE_GRADES", "HIGH_ENTROPY",
            "HIGH_RISK_TAIL", "TEXT_REVIEW", "NUT_DECLARATION", "ENGINE_REVIEW", "INCOMPLETE_RECIPE",
            "PREVIEW_REVIEW", "PREVIEW_FALLBACK", "LEVEL_CHANGED", "SCORE_CHANGED",
            "LIMITED_EVIDENCE", "UNCERTAIN_TEXT", "TRUNCATED_TEXT", "MODEL_DISAGREEMENT",
            "CLOSE_GRADES", "SAFETY_ADJUSTMENT", "BRANCH_UNAVAILABLE", "ADVICE_UNAVAILABLE",
            "BRANCH_HIGH_TAIL", "COMPOUND_EVIDENCE", "RESTRICTED_EVIDENCE", "CN_DIRECT_EVIDENCE",
            "CALIBRATION_UNAVAILABLE", "LOW_CALIBRATED_CONFIDENCE", "CN_SEMANTIC_EVIDENCE", "CN_GRADE_CORRECTION",
            "CN_EXPOSURE_REVIEW");

    private static LinkedHashSet<String> engineReasons(MlPredictionResultVO pred) {
        var reasons = new LinkedHashSet<String>();
        if (pred.getReviewReasons() != null) {
            for (String reason : pred.getReviewReasons()) {
                if (reason != null && MODEL_REASONS.contains(reason)) reasons.add(reason);
            }
        } else if (Boolean.TRUE.equals(pred.getNeedsHumanReview()) && !fallback(pred.getModelArchitecture())) {
            reasons.add("ENGINE_REVIEW");
        }
        return reasons;
    }

    static void requireReview(MlPredictionResultVO pred, String reason) {
        var reasons = engineReasons(pred);
        reasons.add(reason);
        pred.setReviewReasons(List.copyOf(reasons));
        pred.setNeedsHumanReview(true);
    }

    static BigDecimal floor(AiPolicyConfig p) {
        return p.getReviewConfidenceFloor() == null ? new BigDecimal("0.78") : p.getReviewConfidenceFloor();
    }

    private static BigDecimal pendingThreshold(AiPolicyConfig p) {
        return p.getPendingOrderThreshold() == null ? BigDecimal.valueOf(55) : p.getPendingOrderThreshold();
    }

    private static BigDecimal bulletinThreshold(AiPolicyConfig p) {
        return p.getAutoBulletinThreshold() == null ? BigDecimal.valueOf(80) : p.getAutoBulletinThreshold();
    }

    static boolean needsReview(MlPredictionResultVO pred, AiPolicyConfig policy) {
        if (pred == null || pred.getPredictedLevel() == null || !LEVELS.contains(pred.getPredictedLevel())
                || pred.getRiskScore() == null || !Double.isFinite(pred.getRiskScore())
                || pred.getRiskScore() < 0 || pred.getRiskScore() > 100) {
            throw new IllegalStateException("巡检结果缺失或无效，请重新评估");
        }
        var reasons = engineReasons(pred);
        if (fallback(pred.getModelArchitecture())) reasons.add("RULE_FALLBACK");
        Double confidence = pred.getConfidence();
        if (confidence == null) reasons.add("NO_CONFIDENCE");
        else if (!Double.isFinite(confidence) || confidence < 0 || confidence > 1) reasons.add("INVALID_CONFIDENCE");
        else if (confidence < floor(policy).doubleValue()) reasons.add("LOW_CONFIDENCE");
        var advice = pred.getReviewAdvice();
        if (advice != null) {
            if (advice.valid() && !fallback(pred.getModelArchitecture())) {
                advice.collectReasons(reasons, floor(policy).doubleValue());
            } else {
                pred.setReviewAdvice(null);
                reasons.add("ADVICE_UNAVAILABLE");
            }
        }
        if (reasons.isEmpty() && Boolean.TRUE.equals(pred.getNeedsHumanReview())) reasons.add("ENGINE_REVIEW");
        pred.setReviewReasons(List.copyOf(reasons));
        return !reasons.isEmpty();
    }

    static boolean fallback(String architecture) {
        return architecture != null && architecture.toLowerCase(Locale.ROOT).contains("fallback");
    }

    static boolean actionable(MlPredictionResultVO pred, AiPolicyConfig policy) {
        return "MEDIUM_RISK".equals(pred.getPredictedLevel()) || "HIGH_HAZARD".equals(pred.getPredictedLevel())
                || pred.getRiskScore() >= pendingThreshold(policy).doubleValue();
    }

    private static Decision decision(MlPredictionResultVO pred, AiPolicyConfig policy, String status, boolean force) {
        String why = REVIEW.equals(status) ? "REVIEW" : force ? "FORCED"
                : !"PENDING".equals(status) ? "NONE"
                : Set.of("MEDIUM_RISK", "HIGH_HAZARD").contains(pred.getPredictedLevel()) ? "LEVEL" : "SCORE";
        return new Decision(1, pred.getModelVersion(), pred.getRoutedDomain(),
                new Policy(policy.getPolicyMode(), floor(policy), pendingThreshold(policy), bulletinThreshold(policy),
                        !Integer.valueOf(0).equals(policy.getAutoBulletinEnabled()),
                        Integer.valueOf(1).equals(policy.getForceRuleFallback())),
                pred.getReviewReasons(), status, why, pred.getPredictionSet(), pred.getClassProbabilities(),
                pred.getReviewThresholds(), pred.getUncertaintyEntropy(), pred.getCriticalProbability(),
                Map.of("envTemp", "℃", "storageHours", "h", "riskScore", "0–100", "confidence", "0–1"),
                pred.getReviewAdvice());
    }

    private static String textSnapshot(Object value) {
        String json = encode(value);
        if (json.getBytes(StandardCharsets.UTF_8).length > 65535) {
            throw new IllegalArgumentException("巡检依据超出存储上限，请核对输入后重新建档");
        }
        return json;
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public Receipt record(Source source, String requestId, FoodDish dish, Object input, List<?> rules,
                          MlPredictionResultVO pred, AiPolicyConfig policy, boolean forcePending, String description,
                          DishSafetyReportVO snapshot) {
        boolean review = needsReview(pred, policy);
        String status = review ? REVIEW : (forcePending || actionable(pred, policy) ? "PENDING" : "DISMISSED");
        String payloadHash = hash(encode(input));
        String key = requestKey(source, requestId, dish);
        BigDecimal score = BigDecimal.valueOf(pred.getRiskScore()).setScale(2, RoundingMode.HALF_UP);
        String level = pred.getPredictedLevel();
        CanteenStall stall = lockStall(dish.getStallId());
        if (key != null) {
            // 推理前的快查不能代替拿到档口锁后的复查。
            HazardInspectionLog previous = lookup(key, dish, payloadHash);
            if (previous != null) return reuse(previous, stall, dish);
        }

        Decision decision = decision(pred, policy, status, forcePending);
        String inputHash = fingerprint(dish, input, rules, pred, decision, snapshot);
        var same = new LambdaQueryWrapper<HazardInspectionLog>()
                .eq(HazardInspectionLog::getStallId, stall.getId())
                .eq(HazardInspectionLog::getDishId, dish.getId())
                .eq(HazardInspectionLog::getInputHash, inputHash)
                .eq(HazardInspectionLog::getMlPredictedLevel, level)
                .eq(HazardInspectionLog::getCompositeRiskScore, score);
        if ("PENDING".equals(status)) same.in(HazardInspectionLog::getInspectionStatus, OPEN);
        else same.eq(HazardInspectionLog::getInspectionStatus, status);

        LocalDateTime since = LocalDateTime.now().minusMinutes(5);
        if (source == Source.ON_SITE) {
            same.eq(HazardInspectionLog::getInspectionSource, source.name())
                    .ge(HazardInspectionLog::getCreateTime, since);
        } else {
            // 单菜和批量入口共享一次检测；批量扫描还应复用未结的同源旧单。
            same.in(HazardInspectionLog::getInspectionSource, Source.DISH.name(), Source.BATCH.name())
                    .and(w -> w.ge(HazardInspectionLog::getCreateTime, since)
                            .or().eq(HazardInspectionLog::getInspectionSource, Source.BATCH.name()));
        }
        HazardInspectionLog duplicate = inspections.selectOne(same.orderByDesc(HazardInspectionLog::getId).last("LIMIT 1"));
        if (duplicate != null) {
            if (key != null) inspections.rememberReceipt(key, payloadHash, duplicate.getId());
            return reuse(duplicate, stall, dish);
        }

        Double confidence = pred.getConfidence();
        var evidence = new LinkedHashMap<String, Object>();
        evidence.put("decision", decision);
        evidence.put("input", input);
        if (snapshot != null) evidence.put("recipeInput", snapshot.getRecipeInput());
        evidence.put("dishName", dish.getDishName());
        evidence.put("stallName", stall.getStallName());
        evidence.put("model", pred.getModelArchitecture() == null ? "UNKNOWN" : pred.getModelArchitecture());
        evidence.put("needsHumanReview", review);
        evidence.put("predictedLevel", level);
        evidence.put("riskScore", pred.getRiskScore());
        evidence.put("confidence", confidence != null && Double.isFinite(confidence)
                && confidence >= 0 && confidence <= 1 ? confidence : null);
        pred.setNeedsHumanReview(review);
        String remark = (review ? "[待人工核验，未扣分] " : "") + description;
        HazardInspectionLog row = HazardInspectionLog.builder()
                .dishId(dish.getId()).stallId(stall.getId())
                .requestKey(key).inputHash(inputHash).inspectionSource(source.name())
                .inspectionEvidence(textSnapshot(evidence))
                .detectedRules(textSnapshot(rules == null ? List.of() : rules))
                .compositeRiskScore(score).mlPredictedLevel(level)
                .mlConfidence(confidence == null || !Double.isFinite(confidence) || confidence < 0 || confidence > 1
                        ? null : BigDecimal.valueOf(confidence).setScale(3, RoundingMode.HALF_UP))
                .inspectionStatus(status).rectificationRemark(remark.substring(0, Math.min(500, remark.length())))
                .createTime(LocalDateTime.now()).build();
        if (inspections.insert(row) != 1 || row.getId() == null) {
            throw new IllegalStateException("巡检记录未写入，未完成建档");
        }
        BigDecimal scoreBefore = stall.getHygieneScore();
        BigDecimal debit = BigDecimal.ZERO;
        if ("PENDING".equals(status)) {
            debit = changeScore(stall, penalty(level));
            notifyIfRequired(row, dish.getDishName(), policy, false);
        }
        events.publishEvent(new Recorded(source, row.getId(), row.getStallId(), status, scoreBefore, stall.getHygieneScore()));
        inspections.storeAccounting(row.getId(), debit, BigDecimal.ZERO, snapshot == null ? null : encode(snapshot));
        if (key != null) inspections.rememberReceipt(key, payloadHash, row.getId());
        invalidateCaches();
        return new Receipt(row, stall, false, snapshot);
    }

    CanteenStall lockStall(Long id) {
        CanteenStall stall = stalls.lockForInspection(id);
        if (stall == null) throw new ResourceNotFoundException("档口档案不存在: " + id);
        return stall;
    }

    private static BigDecimal penalty(String level) {
        return BigDecimal.valueOf("HIGH_HAZARD".equals(level) ? 3.0 : ("MEDIUM_RISK".equals(level) ? 1.5 : 1.0));
    }

    // 正数表示扣分，返回经过上下限裁剪后的实际扣分。不能因限制把已有分数反向调整。
    private BigDecimal changeScore(CanteenStall stall, BigDecimal debit) {
        BigDecimal current = stall.getHygieneScore() == null ? BigDecimal.valueOf(90) : stall.getHygieneScore();
        BigDecimal next = current.subtract(debit);
        if (debit.signum() > 0) next = next.max(BigDecimal.valueOf(60)).min(current);
        else next = next.min(BigDecimal.valueOf(100)).max(current);
        if (next.compareTo(current) == 0) return BigDecimal.ZERO;
        stall.setHygieneScore(next);
        stall.setSafetyGrade(next.doubleValue() >= 90 ? "A" : (next.doubleValue() >= 80 ? "B" : "C"));
        if (stalls.updateById(stall) != 1) throw new IllegalStateException("档口评分未更新，巡检变更已取消");
        return current.subtract(next);
    }

    // 调用方已在同一事务锁定巡检记录。旧记录没有实扣凭证，不能据名义扣分自动回补。
    void settle(HazardInspectionLog row, String before, String oldLevel) {
        String after = row.getInspectionStatus();
        CanteenStall stall = lockStall(row.getStallId());
        var account = inspections.debits(row.getId());
        BigDecimal risk = account == null ? BigDecimal.ZERO : account.risk();
        BigDecimal rejection = account == null ? BigDecimal.ZERO : account.rejection();
        if ("DISMISSED".equals(after)) {
            changeScore(stall, risk.add(rejection).negate());
            risk = rejection = BigDecimal.ZERO;
        } else if ("RECTIFIED".equals(after)) {
            BigDecimal refund = risk.min(BigDecimal.valueOf(2));
            risk = risk.add(changeScore(stall, refund.negate()));
        } else if ("REJECTED".equals(after) && !"REJECTED".equals(before)) {
            rejection = rejection.add(changeScore(stall, BigDecimal.ONE));
        } else if (OPEN.contains(after) && (!OPEN.contains(before) || !row.getMlPredictedLevel().equals(oldLevel))) {
            BigDecimal wanted = penalty(row.getMlPredictedLevel());
            BigDecimal delta = wanted.subtract(risk);
            if (account == null && OPEN.contains(before)) {
                delta = wanted.subtract(penalty(oldLevel)).max(BigDecimal.ZERO);
            }
            risk = risk.add(changeScore(stall, delta));
        }
        inspections.storeAccounting(row.getId(), risk, rejection, null);
    }

    void notifyIfRequired(HazardInspectionLog row, String dishName, AiPolicyConfig policy, boolean reviewed) {
        double score = row.getCompositeRiskScore() == null ? 0 : row.getCompositeRiskScore().doubleValue();
        double threshold = bulletinThreshold(policy).doubleValue();
        if (!Integer.valueOf(0).equals(policy.getAutoBulletinEnabled())
                && ("HIGH_HAZARD".equals(row.getMlPredictedLevel()) || (!reviewed && score >= threshold))) {
            events.publishEvent(new HighRiskInspectionEvent(this, row.getId(), row.getDishId(), dishName,
                    row.getStallId(), row.getMlPredictedLevel(), score));
        }
    }

    void invalidateCaches() {
        afterCommit(() -> {
            for (String suffix : List.of("", ":CN", ":US")) {
                redis.delete("inspection:overview:stats" + suffix);
                redis.delete("stall:list" + suffix);
                redis.delete(AiGovernanceServiceImpl.ANALYTICS_CACHE_PREFIX + (suffix.isEmpty() ? ":ALL" : suffix));
            }
        });
    }

    void resolveBulletin(HazardInspectionLog row) {
        events.publishEvent(new Resolved(row.getId(), row.getStallId()));
    }

    static void afterCommit(Runnable task) {
        if (!TransactionSynchronizationManager.isSynchronizationActive()) {
            task.run();
            return;
        }
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override public void afterCommit() { task.run(); }
        });
    }

    static AiReviewFeedback reviewReceipt(String snapshot, Long inspectionId, Long reviewerId) {
        try {
            AiReviewFeedback saved = JSON.readValue(snapshot, AiReviewFeedback.class);
            if (saved != null && reviewerId.equals(saved.getReviewerId()) && inspectionId.equals(saved.getInspectionId())) {
                return saved;
            }
        } catch (JsonProcessingException ignored) {
            // Never disclose or replace a damaged receipt.
        }
        throw new IllegalStateException("复核回执读取失败，请核查历史记录");
    }

    static String encode(Object input) {
        try {
            return JSON.writeValueAsString(input);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("无法保存巡检依据", e);
        }
    }

    static String hash(String value) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
