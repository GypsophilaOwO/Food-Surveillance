package com.campus.foodsurveillance.vo;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

/** A view of one inspection. No raw snapshots, user IDs, request hashes or current policy lookups. */
public record InspectionEvidenceVO(
        long inspectionId, String source, LocalDateTime createdAt, String stallName, String dishName,
        String status, String effectiveLevel, String workOrderRemark,
        Observation observation, Judgment original, Decision decision, List<Rule> rules, boolean rulesRecorded,
        List<Review> reviews, LegacyFeedback legacyFeedback, Debits debits, Serving serving, String reviewVersion,
        List<String> warnings) {

    public record Observation(String description, String storageTemp, BigDecimal envTemp,
                              BigDecimal storageHours,
                              @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
                              RecipeInput recipeInput) {}

    public record RecipeInput(String category, String context, List<String> ingredients, Boolean containsRaw) {}

    public record Judgment(String level, String basis, String model, BigDecimal riskScore,
                           BigDecimal confidence, Boolean ruleFallback, Boolean reviewRequired) {}

    public record Policy(String mode, BigDecimal reviewConfidenceFloor, BigDecimal pendingOrderThreshold,
                         BigDecimal autoBulletinThreshold, Boolean autoBulletinEnabled, Boolean forceRuleFallback) {}

    public record Decision(int schemaVersion, String modelVersion, String routedDomain, Policy policy,
                           List<String> reviewReasons, String initialStatus, String orderReason,
                           List<String> predictionSet, Map<String, Double> classProbabilities,
                           Map<String, Double> reviewThresholds, Double uncertaintyEntropy,
                           Double criticalProbability, Map<String, String> units,
                           @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
                           InspectionAdvice reviewAdvice) {}

    public record Rule(String name, String category, String hazardLevel, String ingredientA,
                       String ingredientB, String standard, String prevention, List<String> guideCodes) {}

    public record Review(Long reviewId, LocalDateTime reviewedAt, String reviewer, String verdict, String correctedLevel,
                         String note, boolean synced, String previousStatus, String resultingStatus) {}

    public record LegacyFeedback(LocalDateTime recordedAt, String verdict, String correctedLevel, String note) {}

    public record Debits(BigDecimal risk, BigDecimal rejection) {}

    public record Serving(long runId, String scene, String meal, String pot, LocalDateTime startsAt, boolean complete,
                          List<Lot> lots) {}

    public record Lot(long lotId, String code, String ingredient, BigDecimal quantity, String unit) {}
}
