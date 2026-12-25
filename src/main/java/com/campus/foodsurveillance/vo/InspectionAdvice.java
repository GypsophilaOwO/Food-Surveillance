package com.campus.foodsurveillance.vo;

import java.util.List;
import java.util.Set;

/** Only non-identifying facts observed during this inspection. No inferred values for past records. */
public record InspectionAdvice(
        String evidenceQuality, Boolean truncated,
        String ftLevel, Double ftConfidence, String treeLevel, Double treeConfidence,
        String ensembleLevel, Double ensembleConfidence, Double margin, Double marginFloor,
        Boolean adjusted, String calibrationId, Double temperature, Double calibratedConfidence,
        @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
        HighRisk highRisk,
        @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
        ChineseEvidence chinese) {

    public InspectionAdvice(String quality, Boolean truncated, String ft, Double ftConfidence, String tree,
                            Double treeConfidence, String level, Double confidence, Double margin,
                            Double floor, Boolean adjusted, String id, Double temperature, Double calibrated,
                            HighRisk highRisk) {
        this(quality, truncated, ft, ftConfidence, tree, treeConfidence, level, confidence, margin, floor,
                adjusted, id, temperature, calibrated, highRisk, null);
    }

    /** Priority is a subset of problem evidence. Neither probability is a grade. */
    public record ChineseEvidence(String version, String digest, Double problem, Double priority,
                                  Boolean originalChinese,
                                  @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
                                  String context,
                                  @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
                                  Correction correction,
                                  @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
                                  Exposure exposure) {
        private boolean valid() {
            return "cn-evidence-v1".equals(version) && digest != null && digest.matches("[0-9a-f]{64}")
                    && probability(problem) && probability(priority) && priority <= problem
                    && originalChinese != null && (!originalChinese || problem <= .05)
                    && (context == null || Set.of("NEGATION", "DISPOSITION", "MIXED").contains(context))
                    && (exposure == null || (exposure.valid()
                        && (correction == null || correction.valid() && correction.topics().equals(exposure.active()))))
                    && (correction == null || ((context == null || "MIXED".equals(context))
                        && !originalChinese && problem >= .80 && priority >= .35 && correction.valid()));
        }
    }

    /** A topic may occur in several states for different items or areas. */
    @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
    public record Exposure(String policy, List<String> active, List<String> denied,
                           List<String> contained, List<String> unresolved) {
        private boolean valid() {
            return "cn-exposure-v1".equals(policy)
                    && (active != null || denied != null || contained != null || unresolved != null)
                    && (active == null || Correction.validTopics(active))
                    && (denied == null || Correction.validTopics(denied))
                    && (contained == null || Correction.validTopics(contained))
                    && (unresolved == null || Correction.validTopics(unresolved));
        }
    }

    /** A provisional upgrade only. Never sufficient for automatic disposition. */
    public record Correction(String version, String digest, Double support, List<String> topics) {
        private static final Set<String> SUPPORTED = Set.of("DATE", "CONTACT", "SEPARATION", "SPOILAGE",
                "PESTS", "HYGIENE", "REUSE", "MATERIAL");
        private boolean valid() {
            return "cn-boundary-v1".equals(version) && digest != null && digest.matches("[0-9a-f]{64}")
                    && probability(support) && support >= .5 && validTopics(topics);
        }
        private static boolean validTopics(List<String> topics) {
            return topics != null && !topics.isEmpty()
                    && topics.size() <= SUPPORTED.size() && topics.stream().allMatch(t -> t != null && SUPPORTED.contains(t))
                    && topics.stream().distinct().count() == topics.size();
        }
    }

    public boolean corrected() {
        return chinese != null && chinese.correction() != null;
    }

    /** Observed before protection rules. Older evidence has no branch tails. */
    public record HighRisk(String policy, Double ftHigh, Double treeHigh, Double floor, List<String> topics) {
        public static final String POLICY = "inspection-guard-v1";
        private static final String CN_POLICY = "inspection-guard-v2";
        private static final String RELATION_POLICY = "inspection-guard-v3";
        public static final double FLOOR = .22;
        private static final Set<String> TOPICS = Set.of("TEMPERATURE", "CONTAMINATION", "PESTS",
                "SANITATION", "SOURCE", "CHEMICAL", "PROHIBITED");
        private static final Set<String> DIRECT = Set.of("CN_EXPIRED_FOOD", "CN_RAW_READY",
                "CN_TABLEWARE", "CN_EXPOSURE", "CN_STORAGE");
        private static final Set<String> RELATIONS = Set.of("CN_CONTACT", "CN_PROTECTION", "CN_SOURCE",
                "CN_SPOILAGE", "CN_CREDENTIAL", "CN_FACILITY", "CN_MATERIAL");

        private static boolean consistent(Double high, String grade, Double confidence) {
            if (!probability(high) || grade == null || confidence == null) return false;
            return "HIGH_HAZARD".equals(grade) ? high.equals(confidence)
                    : high <= confidence && high + confidence <= 1.00011;
        }

        private boolean valid(InspectionAdvice a) {
            if (topics == null || topics.size() > TOPICS.size() + DIRECT.size() + RELATIONS.size()
                    || topics.stream().anyMatch(t -> t == null || !(TOPICS.contains(t) || DIRECT.contains(t) || RELATIONS.contains(t)))) {
                return false;
            }
            boolean relation = topics.stream().anyMatch(RELATIONS::contains);
            boolean direct = topics.stream().anyMatch(DIRECT::contains);
            boolean low = "SAFE".equals(a.ensembleLevel) || "LOW_RISK".equals(a.ensembleLevel);
            String required = relation ? RELATION_POLICY : direct ? CN_POLICY : POLICY;
            return required.equals(policy) && (low || !(relation || direct))
                    && floor != null && floor == FLOOR
                    && consistent(ftHigh, a.ftLevel, a.ftConfidence)
                    && consistent(treeHigh, a.treeLevel, a.treeConfidence)
                    && topics.stream().distinct().count() == topics.size();
        }
    }

    private static final Set<String> GRADES = Set.of("SAFE", "LOW_RISK", "MEDIUM_RISK", "HIGH_HAZARD");
    private static final Set<String> QUALITY = Set.of("PRESENT", "LIMITED", "UNCERTAIN");

    private static boolean probability(Double value) {
        return value != null && Double.isFinite(value) && value >= 0 && value <= 1;
    }

    private static boolean vote(String grade, Double confidence) {
        return grade == null ? confidence == null
                : GRADES.contains(grade) && probability(confidence) && confidence >= .25;
    }

    public boolean valid() {
        if (evidenceQuality == null || !QUALITY.contains(evidenceQuality)
                || !vote(ftLevel, ftConfidence) || !vote(treeLevel, treeConfidence)
                || !vote(ensembleLevel, ensembleConfidence)) return false;
        boolean nativeFood = "food-ensemble-v1".equals(calibrationId);
        if (chinese != null && (highRisk == null || !chinese.valid())) return false;
        if (chinese != null && chinese.exposure() != null && chinese.exposure().active() != null
                && (Boolean.TRUE.equals(truncated) || !"PRESENT".equals(evidenceQuality))) return false;
        if (corrected() && !(Boolean.TRUE.equals(adjusted) && Boolean.FALSE.equals(truncated)
                && "PRESENT".equals(evidenceQuality)
                && ("SAFE".equals(ensembleLevel) || "LOW_RISK".equals(ensembleLevel)))) return false;
        if (highRisk != null && (nativeFood || truncated == null || !highRisk.valid(this))) return false;
        boolean calibrated = calibratedConfidence != null;
        if (nativeFood && (calibrated || temperature == null || !(temperature >= .05 && temperature <= 100))) return false;
        if (calibrated && (!"stack-nyc-v1".equals(calibrationId) || temperature == null
                || !(temperature >= .5 && temperature <= 3) || !probability(calibratedConfidence)
                || calibratedConfidence < .25 || !Boolean.FALSE.equals(adjusted))) return false;
        if (!nativeFood && !calibrated && (temperature != null || calibrationId != null)) return false;
        if (ftLevel == null || treeLevel == null || truncated == null) {
            return ensembleLevel == null && calibrationId == null && margin == null && marginFloor == null && adjusted == null;
        }
        return ensembleLevel != null && adjusted != null && probability(margin)
                && margin <= ensembleConfidence && probability(marginFloor) && marginFloor > 0;
    }

    /** Recheck the structured indicators even when the inference service omits a reason code. */
    public void collectReasons(Set<String> reasons, double floor) {
        boolean nativeFood = "food-ensemble-v1".equals(calibrationId);
        if ("LIMITED".equals(evidenceQuality)) reasons.add(nativeFood ? "INCOMPLETE_RECIPE" : "LIMITED_EVIDENCE");
        if ("UNCERTAIN".equals(evidenceQuality)) reasons.add("UNCERTAIN_TEXT");
        if (Boolean.TRUE.equals(truncated)) reasons.add("TRUNCATED_TEXT");
        if (ftLevel == null || treeLevel == null || truncated == null) {
            reasons.add("BRANCH_UNAVAILABLE");
            return;
        }
        if (!ftLevel.equals(treeLevel)) reasons.add("MODEL_DISAGREEMENT");
        if (margin < marginFloor) reasons.add("CLOSE_GRADES");
        if (nativeFood) return;
        if (chinese != null && chinese.exposure() != null) {
            Exposure scope = chinese.exposure();
            if (scope.active() != null || scope.contained() != null || scope.unresolved() != null
                    || "MEDIUM_RISK".equals(ensembleLevel) || "HIGH_HAZARD".equals(ensembleLevel)) {
                reasons.add("CN_EXPOSURE_REVIEW");
            }
        }
        if (chinese != null && !adjusted && ("SAFE".equals(ensembleLevel) || "LOW_RISK".equals(ensembleLevel))
                && (chinese.problem() >= .80 || chinese.priority() >= .35)) {
            reasons.add("CN_SEMANTIC_EVIDENCE");
        }
        if (highRisk != null && !"HIGH_HAZARD".equals(ensembleLevel)) {
            if (ftLevel.equals(treeLevel) && Math.max(highRisk.ftHigh, highRisk.treeHigh) >= highRisk.floor) {
                reasons.add("BRANCH_HIGH_TAIL");
            }
            if (highRisk.topics.contains("PROHIBITED")) reasons.add("RESTRICTED_EVIDENCE");
            // A specific observation can describe the same fact as a legacy topic.
            else if (highRisk.topics.stream().filter(HighRisk.TOPICS::contains).count() >= 2) {
                reasons.add("COMPOUND_EVIDENCE");
            }
            if (highRisk.topics.stream().anyMatch(t -> HighRisk.DIRECT.contains(t) || HighRisk.RELATIONS.contains(t))) {
                reasons.add("CN_DIRECT_EVIDENCE");
            }
        }
        if (corrected()) {
            reasons.add("CN_SEMANTIC_EVIDENCE");
            reasons.add("CN_GRADE_CORRECTION");
            reasons.add("MULTIPLE_GRADES");
        } else if (adjusted) reasons.add("SAFETY_ADJUSTMENT");
        else if (calibratedConfidence == null) reasons.add("CALIBRATION_UNAVAILABLE");
        else if (calibratedConfidence < floor) reasons.add("LOW_CALIBRATED_CONFIDENCE");
    }
}
