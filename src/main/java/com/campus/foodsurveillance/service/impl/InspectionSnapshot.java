package com.campus.foodsurveillance.service.impl;

import com.campus.foodsurveillance.vo.InspectionEvidenceVO.Judgment;
import com.campus.foodsurveillance.vo.InspectionAdvice;
import com.campus.foodsurveillance.vo.InspectionEvidenceVO.Decision;
import com.campus.foodsurveillance.vo.InspectionEvidenceVO.Policy;
import com.campus.foodsurveillance.vo.InspectionEvidenceVO.Observation;
import com.campus.foodsurveillance.vo.InspectionEvidenceVO.RecipeInput;
import com.campus.foodsurveillance.vo.InspectionEvidenceVO.Rule;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.MissingNode;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.LinkedHashMap;
import java.util.Set;

/** Only read known fields. Old snapshots need not deserialize as today's model or report classes. */
final class InspectionSnapshot {
    private static final ObjectMapper JSON = new ObjectMapper()
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
    private static final Set<String> GRADES = Set.of("SAFE", "LOW_RISK", "MEDIUM_RISK", "HIGH_HAZARD");
    private static final JsonNode MISSING = MissingNode.getInstance();

    final List<String> warnings = new ArrayList<>();
    final JsonNode evidence;
    final JsonNode report;
    final JsonNode ruleList;

    InspectionSnapshot(long dishId, String evidenceJson, String reportJson, String rulesJson) {
        evidence = parse(evidenceJson, "巡检证据", false);
        JsonNode saved = parse(reportJson, "首次报告", false);
        if (saved.hasNonNull("dishId") && (!saved.get("dishId").isIntegralNumber()
                || !saved.get("dishId").canConvertToLong() || saved.get("dishId").longValue() != dishId)) {
            warnings.add("首次报告与工单菜品不一致，已忽略该报告");
            saved = MISSING;
        }
        report = saved;
        JsonNode rules = parse(rulesJson, "规则记录", true);
        ruleList = rules.isArray() ? rules : report.path("crossHazardDetails");
    }

    private JsonNode parse(String json, String label, boolean array) {
        if (json == null || json.isBlank()) return MISSING;
        try {
            JsonNode node = JSON.readTree(json);
            if (array ? node.isArray() : node.isObject()) return node;
        } catch (JsonProcessingException ignored) {
            // Never return or log the raw JSON on a parsing error.
        }
        warnings.add(label + "格式异常，仅展示可核实的字段");
        return MISSING;
    }

    static String text(JsonNode node, String field) {
        JsonNode value = node.path(field);
        return value.isTextual() && !value.textValue().isBlank() ? value.textValue() : null;
    }

    private static BigDecimal number(JsonNode node, String field) {
        JsonNode value = node.path(field);
        return value.isNumber() && Double.isFinite(value.doubleValue()) ? value.decimalValue() : null;
    }

    private static BigDecimal valid(BigDecimal value, int max) {
        return value != null && value.signum() >= 0 && value.compareTo(BigDecimal.valueOf(max)) <= 0 ? value : null;
    }

    private static Boolean flag(JsonNode node, String field) {
        return node.path(field).isBoolean() ? node.get(field).booleanValue() : null;
    }

    static String grade(String value) {
        return value != null && GRADES.contains(value) ? value : null;
    }

    @SafeVarargs
    static <T> T first(T... values) {
        for (T value : values) if (value != null) return value;
        return null;
    }

    Observation observation() {
        JsonNode input = evidence.path("input");
        BigDecimal hours = number(input, "storageHours");
        JsonNode recipe = evidence.path("recipeInput");
        RecipeInput saved = null;
        if (recipe.isObject() && recipe.path("ingredients").isArray()) {
            List<String> names = new ArrayList<>();
            for (JsonNode name : recipe.get("ingredients")) {
                if (name.isTextual() && !name.textValue().isBlank()) names.add(name.textValue());
            }
            saved = new RecipeInput(text(recipe, "category"), text(recipe, "context"), names, flag(recipe, "containsRaw"));
        }
        return new Observation(text(input, "violationText"), text(input, "storageTemp"),
                number(input, "envTemp"), hours != null && hours.signum() >= 0 ? hours : null, saved);
    }

    Judgment judgment(String feedbackGrade, String ledgerGrade, boolean reviewed,
                      BigDecimal ledgerScore, BigDecimal ledgerConfidence, boolean reviewPending) {
        JsonNode prediction = report.path("mlPrediction");
        String initial = grade(text(evidence, "predictedLevel"));
        String archived = grade(text(prediction, "predictedLevel"));
        String feedback = grade(feedbackGrade);
        // A synchronized decision can replace the ledger grade. Never infer the original from it afterwards.
        String level = first(initial, archived, feedback, reviewed ? null : grade(ledgerGrade));
        String basis = initial != null ? "EVIDENCE" : archived != null ? "REPORT" : feedback != null ? "FEEDBACK"
                : level != null ? "LEDGER" : null;
        if (level == null) warnings.add("缺少可核实的原始等级，请核对原工单");
        if (level != null && ((archived != null && !level.equals(archived))
                || (feedback != null && !level.equals(feedback)))) {
            warnings.add("不同记录的原判不一致，优先展示建档依据，请核对原工单");
        }

        String model = text(evidence, "model");
        if (model == null || "UNKNOWN".equalsIgnoreCase(model)) model = text(prediction, "modelArchitecture");
        if ("UNKNOWN".equalsIgnoreCase(model)) model = null;
        BigDecimal score = first(valid(number(evidence, "riskScore"), 100),
                valid(number(prediction, "riskScore"), 100), valid(ledgerScore, 100));
        BigDecimal confidence = first(valid(number(evidence, "confidence"), 1),
                valid(number(prediction, "confidence"), 1), valid(ledgerConfidence, 1));
        Boolean required = first(flag(evidence, "needsHumanReview"), flag(prediction, "needsHumanReview"),
                reviewPending ? Boolean.TRUE : null);
        return new Judgment(level, basis, model, score, confidence,
                model == null ? null : InspectionWorkflow.fallback(model), required);
    }

    private static Double probability(JsonNode node, String name) {
        BigDecimal v = valid(number(node, name), 1);
        return v == null ? null : v.doubleValue();
    }

    private static Map<String, Double> distribution(JsonNode node, boolean thresholds) {
        Map<String, Double> result = new LinkedHashMap<>();
        for (String name : List.of("SAFE", "LOW_RISK", "MEDIUM_RISK", "HIGH_HAZARD", "entropy", "highRiskTail")) {
            if (!thresholds && !GRADES.contains(name)) continue;
            Double value = probability(node, name);
            if (value != null) result.put(name, value);
        }
        return result;
    }

    private InspectionAdvice advice(JsonNode node) {
        if (node.isMissingNode() || node.isNull()) return null;
        try {
            InspectionAdvice facts = JSON.treeToValue(node, InspectionAdvice.class);
            if (facts != null && facts.valid()) return facts;
        } catch (JsonProcessingException ignored) {
            // Never replay a damaged record as a fresh prediction.
        }
        warnings.add("模型复核依据格式异常，请核对原始现场记录");
        return null;
    }

    Decision decision() {
        JsonNode d = evidence.path("decision");
        if (d.isMissingNode()) return null;
        if (!d.path("schemaVersion").isIntegralNumber() || !"1".equals(d.path("schemaVersion").asText())) {
            warnings.add("决策依据版本无法识别，仅展示可核实的建档记录");
            return null;
        }
        JsonNode p = d.path("policy");
        Policy policy = new Policy(text(p, "mode"), valid(number(p, "reviewConfidenceFloor"), 1),
                valid(number(p, "pendingOrderThreshold"), 100), valid(number(p, "autoBulletinThreshold"), 100),
                flag(p, "autoBulletinEnabled"), flag(p, "forceRuleFallback"));
        List<String> reasons = new ArrayList<>(), candidates = new ArrayList<>();
        if (d.path("reviewReasons").isArray()) {
            for (JsonNode r : d.path("reviewReasons")) {
                if (r.isTextual() && r.textValue().matches("[A-Z_]{2,40}")) reasons.add(r.textValue());
            }
        }
        if (d.path("predictionSet").isArray()) {
            for (JsonNode g : d.path("predictionSet")) if (grade(g.textValue()) != null) candidates.add(g.textValue());
        }
        Map<String, String> units = new LinkedHashMap<>();
        for (String k : List.of("envTemp", "storageHours", "riskScore", "confidence")) {
            String value = text(d.path("units"), k);
            if (value != null) units.put(k, value);
        }
        return new Decision(1, text(d, "modelVersion"), text(d, "routedDomain"), policy,
                reasons, text(d, "initialStatus"), text(d, "orderReason"), candidates,
                distribution(d.path("classProbabilities"), false), distribution(d.path("reviewThresholds"), true),
                probability(d, "uncertaintyEntropy"), probability(d, "criticalProbability"), units,
                advice(d.path("reviewAdvice")));
    }

    List<Rule> rules() {
        List<Rule> rules = new ArrayList<>();
        if (!ruleList.isArray()) return rules;
        for (JsonNode rule : ruleList) {
            String name = text(rule, "ruleName");
            if (name == null) continue;
            List<String> codes = new ArrayList<>();
            JsonNode guides = rule.path("matchedCcpGuides");
            if (guides.isArray()) {
                for (JsonNode code : guides) {
                    if (code.isTextual() && !code.textValue().isBlank()) codes.add(code.textValue());
                }
            }
            rules.add(new Rule(name, first(text(rule, "ruleCategory"), text(rule, "externalHazardCategoryZh")),
                    text(rule, "hazardLevel"), text(rule, "ingredientAName"), text(rule, "ingredientBName"),
                    text(rule, "sourceStandard"), text(rule, "preventiveMeasure"), codes));
        }
        if (rules.size() != ruleList.size()) warnings.add("部分规则缺少名称或格式异常，未计入展示");
        return rules;
    }
}
