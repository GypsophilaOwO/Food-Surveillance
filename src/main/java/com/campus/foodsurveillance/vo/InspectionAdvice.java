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
        HighRisk highRisk) {

    /** Observed before protection rules. Older evidence has no branch tails. */
    public record HighRisk(String policy, Double ftHigh, Double treeHigh, Double floor, List<String> topics) {
        public static final String POLICY = "inspection-guard-v1";
        public static final double FLOOR = .22;
        private static final Set<String> TOPICS = Set.of("TEMPERATURE", "CONTAMINATION", "PESTS",
                "SANITATION", "SOURCE", "CHEMICAL", "PROHIBITED");

        private static boolean consistent(Double high, String grade, Double confidence) {
            if (!probability(high) || grade == null || confidence == null) return false;
            return "HIGH_HAZARD".equals(grade) ? high.equals(confidence)
                    : high <= confidence && high + confidence <= 1.00011;
        }

        private boolean valid(InspectionAdvice a) {
            return POLICY.equals(policy) && floor != null && floor == FLOOR
                    && consistent(ftHigh, a.ftLevel, a.ftConfidence)
                    && consistent(treeHigh, a.treeLevel, a.treeConfidence)
                    && topics != null && topics.size() <= TOPICS.size()
                    && topics.stream().allMatch(t -> t != null && TOPICS.contains(t))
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
        if (highRisk != null && !"HIGH_HAZARD".equals(ensembleLevel)) {
            if (ftLevel.equals(treeLevel) && Math.max(highRisk.ftHigh, highRisk.treeHigh) >= highRisk.floor) {
                reasons.add("BRANCH_HIGH_TAIL");
            }
            if (highRisk.topics.contains("PROHIBITED")) reasons.add("RESTRICTED_EVIDENCE");
            else if (highRisk.topics.size() >= 2) reasons.add("COMPOUND_EVIDENCE");
        }
        if (adjusted) reasons.add("SAFETY_ADJUSTMENT");
        else if (calibratedConfidence == null) reasons.add("CALIBRATION_UNAVAILABLE");
        else if (calibratedConfidence < floor) reasons.add("LOW_CALIBRATED_CONFIDENCE");
    }
}
