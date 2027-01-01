package com.campus.foodsurveillance.ml;

import com.campus.foodsurveillance.dto.StallInspectionCheckDTO;
import com.campus.foodsurveillance.vo.MlPredictionResultVO;
import com.campus.foodsurveillance.vo.ModelMetricsVO;
import com.campus.foodsurveillance.vo.OcrScanResultVO;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.springframework.web.client.HttpStatusCodeException;
import org.springframework.web.client.RestClient;

import java.net.http.HttpClient;
import java.time.Duration;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Semaphore;

/**
 * PyTorch 多模态深度学习微服务 HTTP 客户端 (支持连接复用、并发舱壁限流与快速降级)
 */
@Slf4j
@Component
public class DlServiceClient {

    private static final int MAX_CONCURRENT_INFERENCE = 32;

    private static final Set<String> GRADES = Set.of("SAFE", "LOW_RISK", "MEDIUM_RISK", "HIGH_HAZARD");
    // The service rounds each of four probabilities to four decimals.
    private static final double ROUNDING_ERROR = 4 * 0.00005 + 1e-9;

    private final boolean enabled;
    private final String baseUrl;
    private final RestClient restClient;
    private final RestClient ocrRestClient;
    private final ObjectMapper objectMapper = new ObjectMapper();
    private final Semaphore bulkhead = new Semaphore(MAX_CONCURRENT_INFERENCE);

    public DlServiceClient(boolean enabled, String baseUrl, int timeoutMs) {
        this(enabled, baseUrl, timeoutMs, "");
    }

    @Autowired
    public DlServiceClient(
            @Value("${food-surveillance.dl.enabled:true}") boolean enabled,
            @Value("${food-surveillance.dl.base-url:http://localhost:8000}") String baseUrl,
            @Value("${food-surveillance.dl.timeout-ms:2500}") int timeoutMs,
            @Value("${food-surveillance.dl.internal-token:}") String internalToken) {
        this(enabled, baseUrl, timeoutMs, internalToken, HttpClient.newBuilder()
                .version(HttpClient.Version.HTTP_1_1)
                .connectTimeout(Duration.ofMillis(timeoutMs))
                .build());
    }

    private DlServiceClient(boolean enabled, String baseUrl, int timeoutMs, String token, HttpClient shared) {
        this(enabled, baseUrl, client(shared, Math.max(timeoutMs, 3500), token),
                client(shared, Math.max(timeoutMs, 30000), token));
    }

    public DlServiceClient(boolean enabled, String baseUrl, RestClient fast, RestClient ocr) {
        this.enabled = enabled;
        this.baseUrl = baseUrl.endsWith("/") ? baseUrl.substring(0, baseUrl.length() - 1) : baseUrl;
        this.restClient = fast;
        this.ocrRestClient = ocr;
    }

    private static RestClient client(HttpClient shared, int readTimeout, String token) {
        var factory = new JdkClientHttpRequestFactory(shared);
        factory.setReadTimeout(Duration.ofMillis(readTimeout));
        var builder = RestClient.builder().requestFactory(factory);
        if (token != null && !token.isBlank()) {
            builder.defaultHeader("X-Internal-Token", token.trim());
        }
        return builder.build();
    }

    private static boolean inRange(Double value, double max) {
        return value != null && Double.isFinite(value) && value >= 0 && value <= max;
    }

    /** Reject partial inference responses before they can be persisted as model evidence. */
    private static boolean validPrediction(MlPredictionResultVO result) {
        String level = result.getPredictedLevel();
        var probabilities = result.getClassProbabilities();
        var candidates = result.getPredictionSet();
        if (level == null || !GRADES.contains(level) || !inRange(result.getRiskScore(), 100)
                || !inRange(result.getConfidence(), 1) || result.getNeedsHumanReview() == null
                || result.getModelVersion() == null || result.getModelVersion().isBlank()
                || result.getModelArchitecture() == null || result.getModelArchitecture().isBlank()
                || probabilities == null || !probabilities.keySet().equals(GRADES)
                || candidates == null || !candidates.contains(level)
                || candidates.stream().anyMatch(c -> c == null || !GRADES.contains(c))
                || candidates.stream().distinct().count() != candidates.size()
                || (candidates.size() > 1 && !result.getNeedsHumanReview())) return false;

        double total = 0;
        for (Double p : probabilities.values()) {
            if (!inRange(p, 1) || p > result.getConfidence()) return false;
            total += p;
        }
        return Math.abs(total - 1) <= ROUNDING_ERROR
                && result.getConfidence().equals(probabilities.get(level))
                && (result.getCriticalProbability() == null || inRange(result.getCriticalProbability(), 1))
                && (result.getUncertaintyEntropy() == null || inRange(result.getUncertaintyEntropy(), 1));
    }

    private static void checkAdvice(MlPredictionResultVO prediction, boolean food) {
        var advice = prediction.getReviewAdvice();
        var reasons = new LinkedHashSet<String>();
        if (prediction.getReviewReasons() != null) reasons.addAll(prediction.getReviewReasons());
        reasons.remove(null);
        if (advice == null || !advice.valid()
                || (advice.corrected() && (!"MEDIUM_RISK".equals(prediction.getPredictedLevel())
                    || !prediction.getPredictionSet().contains(advice.ensembleLevel())))
                || (!food && advice.ensembleLevel() != null && advice.highRisk() == null)
                || (advice.ensembleLevel() != null && food != "food-ensemble-v1".equals(advice.calibrationId()))
                || (Boolean.FALSE.equals(advice.adjusted())
                    && (!prediction.getPredictedLevel().equals(advice.ensembleLevel())
                    || !prediction.getConfidence().equals(advice.ensembleConfidence())))) {
            prediction.setReviewAdvice(null);
            reasons.add("ADVICE_UNAVAILABLE");
        } else {
            // The site-specific confidence floor is applied later by InspectionWorkflow.
            advice.collectReasons(reasons, 0);
        }
        prediction.setReviewReasons(List.copyOf(reasons));
        if (!reasons.isEmpty()) prediction.setNeedsHumanReview(true);
    }

    public boolean isEnabled() {
        return enabled;
    }

    public Map<String, Object> checkHealth() {
        if (!enabled) {
            return Map.of("status", "DISABLED", "reason", "food-surveillance.dl.enabled=false");
        }
        try {
            ResponseEntity<Map<String, Object>> resp = restClient.get().uri(baseUrl + "/health/complete")
                    .retrieve().toEntity(new ParameterizedTypeReference<>() {});
            if (resp.getStatusCode().is2xxSuccessful() && resp.getBody() != null) {
                return resp.getBody();
            }
        } catch (Exception e) {
            log.debug("PyTorch DL service health check unavailable: {}", e.getMessage());
        }
        return Map.of("status", "DOWN", "baseUrl", baseUrl);
    }

    public MlPredictionResultVO predictDish(
            String dishName,
            String category,
            List<String> ingredients,
            MlFeatureVector vector,
            boolean containsRaw,
            Double storageHours,
            Double envTemp,
            String extraText) {
        return predictDish(dishName, category, ingredients, vector, containsRaw, storageHours, envTemp, extraText, null);
    }

    public MlPredictionResultVO predictDish(
            String dishName,
            String category,
            List<String> ingredients,
            MlFeatureVector vector,
            boolean containsRaw,
            Double storageHours,
            Double envTemp,
            String extraText,
            String dataDomain) {
        if (!enabled || !bulkhead.tryAcquire()) {
            if (enabled) {
                log.warn("PyTorch 推理并发达到舱壁阈值({})，快速降级本地毒理引擎", MAX_CONCURRENT_INFERENCE);
            }
            return null;
        }
        try {
            Map<String, Object> payload = new HashMap<>();
            payload.put("dishName", dishName != null ? dishName : "");
            payload.put("category", category != null ? category : "");
            payload.put("ingredients", ingredients != null ? ingredients : Collections.emptyList());
            payload.put("ingredientCount", vector.getIngredientCount() != null ? vector.getIngredientCount().intValue() : 1);
            payload.put("additivesCount", vector.getAdditiveCount() != null ? vector.getAdditiveCount().intValue() : 0);
            payload.put("additiveStackIndex", vector.getAdditiveStackIndex() != null ? vector.getAdditiveStackIndex() : 0.0);
            payload.put("crossRuleHits", vector.getCrossRuleHits() != null ? vector.getCrossRuleHits().intValue() : 0);
            payload.put("maxCrossSeverity", vector.getMaxCrossSeverity() != null ? vector.getMaxCrossSeverity().intValue() : 0);
            payload.put("containsRaw", containsRaw);
            payload.put("storageHours", storageHours != null ? storageHours : 1.5);
            payload.put("envTemp", envTemp != null ? envTemp : 25.0);
            payload.put("stallHygieneScore", vector.getStallHygieneScore() != null ? vector.getStallHygieneScore() : 95.0);
            payload.put("stallViolationCount", vector.getStallViolationCount() != null ? vector.getStallViolationCount().intValue() : 0);
            payload.put("userAllergenMatch", vector.getUserAllergenMatch() != null ? vector.getUserAllergenMatch().intValue() : 0);
            payload.put("userChronicConflict", vector.getUserChronicConflict() != null ? vector.getUserChronicConflict().intValue() : 0);
            payload.put("purineLoad", vector.getPurineLoad() != null ? vector.getPurineLoad() : 20.0);
            payload.put("glycemicLoad", vector.getGlycemicLoad() != null ? vector.getGlycemicLoad() : 30.0);
            if (vector.getEnergyKcal100g() != null) payload.put("energyKcal100g", vector.getEnergyKcal100g());
            if (vector.getFat100g() != null) payload.put("fat100g", vector.getFat100g());
            if (vector.getSugars100g() != null) payload.put("sugars100g", vector.getSugars100g());
            if (vector.getProteins100g() != null) payload.put("proteins100g", vector.getProteins100g());
            if (vector.getSodium100g() != null) payload.put("sodium100g", vector.getSodium100g());
            payload.put("extraText", extraText != null ? extraText : "");
            if (dataDomain != null && !dataDomain.isBlank()) {
                payload.put("dataDomain", dataDomain.trim().toUpperCase(java.util.Locale.ROOT));
            }

            ResponseEntity<MlPredictionResultVO> resp = restClient.post().uri(baseUrl + "/predict/dish/review")
                    .body(payload).retrieve().toEntity(MlPredictionResultVO.class);
            if (resp.getStatusCode().is2xxSuccessful() && resp.getBody() != null) {
                MlPredictionResultVO vo = resp.getBody();
                String domain = vo.getRoutedDomain();
                if (validPrediction(vo) && ("CN".equals(domain) || "US".equals(domain))
                        && (dataDomain == null || dataDomain.isBlank() || domain.equalsIgnoreCase(dataDomain.trim()))) {
                    vo.setFeatureVector(vector.toMap());
                    checkAdvice(vo, true);
                    return vo;
                }
                log.warn("PyTorch /predict/dish 返回不完整或不一致的预测结果，自动降级本地引擎");
            }
        } catch (Exception e) {
            log.warn("PyTorch /predict/dish 调用不可用，自动降级为本地集成引擎: {}", e.getClass().getSimpleName());
        } finally {
            bulkhead.release();
        }
        return null;
    }

    public MlPredictionResultVO predictInspection(StallInspectionCheckDTO dto) {
        if (!enabled || !bulkhead.tryAcquire()) {
            return null;
        }
        try {
            ResponseEntity<MlPredictionResultVO> resp = restClient.post().uri(baseUrl + "/predict/inspection/review")
                    .body(dto).retrieve().toEntity(MlPredictionResultVO.class);
            if (resp.getStatusCode().is2xxSuccessful() && resp.getBody() != null) {
                MlPredictionResultVO vo = resp.getBody();
                if (validPrediction(vo)) {
                    checkAdvice(vo, false);
                    return vo;
                }
                log.warn("PyTorch /predict/inspection/review 返回不完整或不一致的预测结果，自动降级本地规则评估");
            }
        } catch (Exception e) {
            log.warn("PyTorch /predict/inspection/review 调用不可用，自动降级为本地规则评估: {}", e.getClass().getSimpleName());
        } finally {
            bulkhead.release();
        }
        return null;
    }

    public OcrScanResultVO scanLabelImage(byte[] imageBytes, String filename) {
        String safeName = (filename != null && !filename.isBlank()) ? filename : "label.png";
        MultiValueMap<String, Object> body = new LinkedMultiValueMap<>();
        body.add("file", new ByteArrayResource(imageBytes) {
            @Override
            public String getFilename() {
                return safeName;
            }
        });
        return reviewLabel("ocr-label", MediaType.MULTIPART_FORM_DATA, body);
    }

    public OcrScanResultVO scanLabelText(String text) {
        return reviewLabel("label-text", MediaType.APPLICATION_JSON, Map.of("text", text));
    }

    private OcrScanResultVO reviewLabel(String path, MediaType type, Object body) {
        if (!enabled || !bulkhead.tryAcquire()) {
            return null;
        }
        try {
            ResponseEntity<OcrScanResultVO> resp = ocrRestClient.post().uri(baseUrl + "/predict/" + path + "/review")
                    .contentType(type).body(body).retrieve().toEntity(OcrScanResultVO.class);
            if (resp.getStatusCode().is2xxSuccessful()) {
                var scan = resp.getBody();
                // Front-only images carry guidance, never a partial risk assessment.
                if ("ocr-label".equals(path) && scan != null && Boolean.FALSE.equals(scan.getHasIngredientList())
                        && scan.getPackageVision() != null && scan.getMlPrediction() == null
                        && (scan.getDetectedIngredients() == null || scan.getDetectedIngredients().isEmpty())) {
                    return OcrScanResultVO.builder().hasIngredientList(false).packageVision(scan.getPackageVision())
                            .detectedIngredients(List.of()).extractedText("").ocrLines(List.of()).build();
                }
                if (scan == null || scan.getMlPrediction() == null || !validPrediction(scan.getMlPrediction())) {
                    log.warn("OCR 返回的模型结果不完整，未采纳该次评估");
                    return null;
                }
                checkAdvice(scan.getMlPrediction(), true);
                return scan;
            }
        } catch (HttpStatusCodeException e) {
            int code = e.getStatusCode().value();
            String detail = extractFastApiDetail(e.getResponseBodyAsString());
            if (code == 400 || code == 413 || code == 422) {
                throw new IllegalArgumentException(detail != null ? detail : "请核对完整的配料表后重试");
            }
            log.warn("包装核对服务 {} 响应异常 ({})", path, code);
        } catch (Exception e) {
            log.warn("包装核对服务 {} 调用失败 ({})", path, e.getClass().getSimpleName());
        } finally {
            bulkhead.release();
        }
        return null;
    }

    private String extractFastApiDetail(String body) {
        if (body == null || body.isBlank()) return null;
        try {
            JsonNode node = objectMapper.readTree(body);
            JsonNode detail = node.get("detail");
            if (detail != null && detail.isString() && !detail.stringValue().isBlank()) {
                return detail.stringValue();
            }
        } catch (Exception ignored) {
            // 非 JSON 错误体直接回退
        }
        return null;
    }

    public ModelMetricsVO fetchMetrics() {
        if (!enabled) {
            return null;
        }
        try {
            ResponseEntity<ModelMetricsVO> resp = restClient.get().uri(baseUrl + "/metrics")
                    .retrieve().toEntity(ModelMetricsVO.class);
            if (resp.getStatusCode().is2xxSuccessful() && resp.getBody() != null) {
                return resp.getBody();
            }
        } catch (Exception e) {
            log.debug("PyTorch /metrics 暂不可用，尝试读取本地离线训练指标: {}", e.getMessage());
        }
        return null;
    }
}
