package com.campus.foodsurveillance.service.impl;

import com.campus.foodsurveillance.mapper.AiReviewFeedbackMapper.LearningRow;
import com.campus.foodsurveillance.vo.InspectionAdvice;
import com.campus.foodsurveillance.vo.InspectionEvidenceVO.Decision;
import com.campus.foodsurveillance.vo.ReviewLearningVO;
import com.campus.foodsurveillance.vo.ReviewLearningVO.Group;
import com.campus.foodsurveillance.vo.ReviewLearningVO.Replay;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.json.JsonMapper;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.TreeMap;

/** A supervised, read-only search for extra review opportunities, never an auto-grader. */
final class ReviewLearning {
    static final int LIMIT = 2000;
    private static final ObjectMapper JSON = JsonMapper.builder()
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .disable(com.fasterxml.jackson.databind.MapperFeature.ALLOW_COERCION_OF_SCALARS).build();
    private static final List<String> LEVELS = List.of("SAFE", "LOW_RISK", "MEDIUM_RISK", "HIGH_HAZARD");
    private static final List<Double> CANDIDATES = List.of(.20, .15, .10, .05);

    record Sample(long stall, LocalDateTime inspected, LocalDateTime reviewed, String description,
                  double signal, boolean flagged, boolean raised) {}

    private static Decision decision(LearningRow row) {
        if (row.decision() == null || row.stall() == null || row.stall() <= 0 || row.descriptionHash() == null
                // The inspection column has whole-second precision. MySQL may round it up.
                || row.reviewed() == null || row.inspected() == null || row.reviewed().plusSeconds(1).isBefore(row.inspected())
                || row.original() == null || row.corrected() == null) return null;
        int from = LEVELS.indexOf(row.original()), to = LEVELS.indexOf(row.corrected());
        if (from < 0 || from >= 3 || to < 0) return null;
        String verdict = to == from ? "ACCURATE" : to > from ? "FALSE_NEGATIVE" : "FALSE_POSITIVE";
        if (!verdict.equals(row.verdict())) return null;
        Decision d;
        try {
            d = JSON.readValue(row.decision(), Decision.class);
        } catch (JsonProcessingException ignored) {
            return null;
        }
        if (d == null || d.schemaVersion() != 1 || d.modelVersion() == null
                || !d.modelVersion().matches("sha256:[0-9a-f]{64}") || d.initialStatus() == null
                || !Set.of("PENDING", "DISMISSED", "REVIEW_REQUIRED").contains(d.initialStatus())
                || d.reviewReasons() == null || d.policy() == null || d.policy().reviewConfidenceFloor() == null
                || !Boolean.FALSE.equals(d.policy().forceRuleFallback())) return null;
        var a = d.reviewAdvice();
        if (a == null || !a.valid() || a.chinese() != null || a.highRisk() == null || !row.original().equals(a.ensembleLevel())
                || !"stack-nyc-v1".equals(a.calibrationId()) || !"PRESENT".equals(a.evidenceQuality())
                || Boolean.TRUE.equals(a.truncated())) return null;
        var scores = d.classProbabilities();
        if (scores == null || scores.size() != 4 || !scores.keySet().containsAll(LEVELS)
                || !a.ensembleConfidence().equals(scores.get(row.original()))
                || scores.values().stream().anyMatch(p -> p == null || !Double.isFinite(p)
                        || p < 0 || p > a.ensembleConfidence())
                || Math.abs(scores.values().stream().mapToDouble(Double::doubleValue).sum() - 1) > .00021) return null;
        boolean flagged = "REVIEW_REQUIRED".equals(d.initialStatus());
        boolean recordedReasons = !d.reviewReasons().isEmpty();
        if (flagged != recordedReasons) return null;
        double floor = d.policy().reviewConfidenceFloor().doubleValue();
        if (!(floor >= 0 && floor <= 1)) return null;
        Set<String> required = new HashSet<>();
        a.collectReasons(required, floor);
        if (a.ensembleConfidence() < floor) required.add("LOW_CONFIDENCE");
        if (!d.reviewReasons().containsAll(required)) return null;
        return d;
    }

    static ReviewLearningVO report(List<LearningRow> input) {
        var models = new TreeMap<String, List<Sample>>();
        var exclusions = new TreeMap<String, Integer>();
        int scanned = Math.min(LIMIT, input.size()), duplicates = 0;
        for (var row : input.subList(0, scanned)) {
            if (!Integer.valueOf(1).equals(row.synced())) {
                exclusions.merge("OPINION_ONLY", 1, Integer::sum);
                continue;
            }
            if (!Integer.valueOf(1).equals(row.documented())) {
                exclusions.merge("NO_NOTE", 1, Integer::sum);
                continue;
            }
            if ("HIGH_HAZARD".equals(row.original())) {
                exclusions.merge("ALREADY_HIGH", 1, Integer::sum);
                continue;
            }
            var d = decision(row);
            if (d == null) {
                exclusions.merge("INELIGIBLE_EVIDENCE", 1, Integer::sum);
                continue;
            }
            InspectionAdvice.HighRisk signal = d.reviewAdvice().highRisk();
            models.computeIfAbsent(d.modelVersion(), ignored -> new ArrayList<>()).add(new Sample(
                    row.stall(), row.inspected(), row.reviewed(), row.descriptionHash(),
                    Math.max(signal.ftHigh(), signal.treeHigh()), "REVIEW_REQUIRED".equals(d.initialStatus()),
                    "HIGH_HAZARD".equals(row.corrected())));
        }
        var groups = new ArrayList<Group>();
        for (var entry : models.entrySet()) {
            var rows = entry.getValue();
            rows.sort(Comparator.comparing(Sample::inspected).thenComparing(Sample::reviewed)
                    .thenComparingLong(Sample::stall));
            // The earliest eligible observation wins. A later label must never
            // change inclusion or the label of an earlier training example.
            var seen = new HashMap<String, Boolean>();
            var unique = new ArrayList<Sample>();
            for (var row : rows) {
                Boolean first = seen.putIfAbsent(row.description(), row.raised());
                if (first == null) {
                    unique.add(row);
                } else if (first != row.raised()) {
                    exclusions.merge("CONFLICT", 1, Integer::sum);
                } else {
                    duplicates++;
                }
            }
            if (!unique.isEmpty()) groups.add(fit(entry.getKey(), unique));
        }
        int excluded = exclusions.values().stream().mapToInt(Integer::intValue).sum();
        return new ReviewLearningVO(scanned, excluded, exclusions, duplicates, input.size() > LIMIT, groups);
    }

    private static int raised(List<Sample> rows) {
        return (int) rows.stream().filter(Sample::raised).count();
    }

    private static Replay replay(List<Sample> rows, Double threshold) {
        if (threshold == null) return new Replay(rows.size(), raised(rows), null, null);
        var selected = rows.stream().filter(r -> r.signal() >= threshold).toList();
        return new Replay(rows.size(), raised(rows), selected.size(), raised(selected));
    }

    static Group fit(String version, List<Sample> rows) {
        // Learn only on opportunities the existing rules did not flag. Do not claim
        // recovery for records that already had a human in the loop.
        var pool = rows.stream().filter(r -> !r.flagged()).sorted(Comparator.comparing(Sample::inspected)).toList();
        var split = pool.isEmpty() ? LocalDateTime.MIN : pool.get(pool.size() * 2 / 3).inspected();
        var train = pool.stream().filter(r -> r.stall() % 3 != 0 && r.reviewed().isBefore(split)).toList();
        var test = pool.stream().filter(r -> r.stall() % 3 == 0 && !r.inspected().isBefore(split)).toList();
        Double best = null;
        String status = "COLLECTING";
        if (train.size() >= 20 && raised(train) >= 3 && raised(train) < train.size()) {
            status = "NO_CANDIDATE";
            int most = 0;
            for (double threshold : CANDIDATES) {
                var t = replay(train, threshold);
                if (t.alerts() * 5 > t.samples() || t.captured() <= most) continue;
                long stalls = train.stream().filter(s -> s.raised() && s.signal() >= threshold)
                        .map(Sample::stall).distinct().count();
                if (stalls < 2) continue;
                best = threshold;
                most = t.captured();
            }
        }
        var check = replay(test, best);
        if (best != null) {
            if (check.samples() < 10 || check.misses() < 2 || check.misses() == check.samples()) {
                status = "NEEDS_VALIDATION";
            } else {
                status = check.alerts() * 5 <= check.samples() && check.captured() >= 2
                        ? "READY_FOR_REVIEW" : "NOT_PASSED";
            }
        }
        return new Group(version, rows.size(), raised(rows), raised(rows) - raised(pool), pool.size(),
                raised(pool), status, best, replay(train, best), check);
    }
}
