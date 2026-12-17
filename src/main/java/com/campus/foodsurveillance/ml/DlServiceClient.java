package com.campus.foodsurveillance.ml;

import com.campus.foodsurveillance.dto.StallInspectionCheckDTO;
import com.campus.foodsurveillance.vo.MlPredictionResultVO;
import com.campus.foodsurveillance.vo.ModelMetricsVO;
import com.campus.foodsurveillance.vo.OcrScanResultVO;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.client.ClientHttpRequestInterceptor;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.springframework.web.client.HttpStatusCodeException;
import org.springframework.web.client.RestTemplate;

import java.net.http.HttpClient;
import java.time.Duration;
import java.util.Collections;
import java.util.HashMap;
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
    private final RestTemplate restTemplate;
    private final RestTemplate ocrRestTemplate;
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
        this.enabled = enabled;
        this.baseUrl = baseUrl.endsWith("/") ? baseUrl.substring(0, baseUrl.length() - 1) : baseUrl;

        HttpClient httpClient = HttpClient.newBuilder()
                .version(HttpClient.Version.HTTP_1_1)
                .connectTimeout(Duration.ofMillis(timeoutMs))
                .build();
        JdkClientHttpRequestFactory fastFactory = new JdkClientHttpRequestFactory(httpClient);
        fastFactory.setReadTimeout(Duration.ofMillis(Math.max(timeoutMs, 3500)));
        this.restTemplate = new RestTemplate(fastFactory);

        JdkClientHttpRequestFactory ocrFactory = new JdkClientHttpRequestFactory(httpClient);
        ocrFactory.setReadTimeout(Duration.ofMillis(Math.max(timeoutMs, 30000)));
        this.ocrRestTemplate = new RestTemplate(ocrFactory);

        if (internalToken != null && !internalToken.isBlank()) {
            String tokenValue = internalToken.trim();
            ClientHttpRequestInterceptor tokenInterceptor = (request, body, execution) -> {
                request.getHeaders().set("X-Internal-Token", tokenValue);
                return execution.execute(request, body);
            };
            this.restTemplate.getInterceptors().add(tokenInterceptor);
            this.ocrRestTemplate.getInterceptors().add(tokenInterceptor);
        }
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

    public boolean isEnabled() {
        return enabled;
    }

    public Map<String, Object> checkHealth() {
        if (!enabled) {
            return Map.of("status", "DISABLED", "reason", "food-surveillance.dl.enabled=false");
        }
        try {
            ResponseEntity<Map<String, Object>> resp = restTemplate.exchange(
                    baseUrl + "/health",
                    HttpMethod.GET,
                    null,
                    new ParameterizedTypeReference<Map<String, Object>>() {});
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

            ResponseEntity<MlPredictionResultVO> resp = restTemplate.postForEntity(
                    baseUrl + "/predict/dish", payload, MlPredictionResultVO.class);
            if (resp.getStatusCode().is2xxSuccessful() && resp.getBody() != null) {
                MlPredictionResultVO vo = resp.getBody();
                String domain = vo.getRoutedDomain();
                if (validPrediction(vo) && ("CN".equals(domain) || "US".equals(domain))
                        && (dataDomain == null || dataDomain.isBlank() || domain.equalsIgnoreCase(dataDomain.trim()))) {
                    vo.setFeatureVector(vector.toMap());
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
            ResponseEntity<MlPredictionResultVO> resp = restTemplate.postForEntity(
                    baseUrl + "/predict/inspection", dto, MlPredictionResultVO.class);
            if (resp.getStatusCode().is2xxSuccessful() && resp.getBody() != null) {
                MlPredictionResultVO vo = resp.getBody();
                if (validPrediction(vo)) {
                    return vo;
                }
                log.warn("PyTorch /predict/inspection 返回不完整或不一致的预测结果，自动降级本地规则评估");
            }
        } catch (Exception e) {
            log.warn("PyTorch /predict/inspection 调用不可用，自动降级为本地规则评估: {}", e.getClass().getSimpleName());
        } finally {
            bulkhead.release();
        }
        return null;
    }

    public OcrScanResultVO scanLabelImage(byte[] imageBytes, String filename) {
        if (!enabled || !bulkhead.tryAcquire()) {
            return null;
        }
        try {
            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(MediaType.MULTIPART_FORM_DATA);

            String safeName = (filename != null && !filename.isBlank()) ? filename : "label.png";
            ByteArrayResource resource = new ByteArrayResource(imageBytes) {
                @Override
                public String getFilename() {
                    return safeName;
                }
            };

            MultiValueMap<String, Object> body = new LinkedMultiValueMap<>();
            body.add("file", resource);

            HttpEntity<MultiValueMap<String, Object>> entity = new HttpEntity<>(body, headers);
            ResponseEntity<OcrScanResultVO> resp = ocrRestTemplate.postForEntity(
                    baseUrl + "/predict/ocr-label", entity, OcrScanResultVO.class);
            if (resp.getStatusCode().is2xxSuccessful()) {
                return resp.getBody();
            }
        } catch (HttpStatusCodeException e) {
            int code = e.getStatusCode().value();
            String detail = extractFastApiDetail(e.getResponseBodyAsString());
            if (code >= 400 && code < 500) {
                log.warn("PyTorch /predict/ocr-label 校验拒收 ({}): {}", code, detail);
                throw new IllegalArgumentException(detail != null ? detail : "图片中未识别到清晰的配料文字，请更换更清晰的图片");
            }
            log.warn("PyTorch /predict/ocr-label 服务端异常 ({}): {}", code, detail != null ? detail : e.getMessage());
        } catch (Exception e) {
            log.warn("PyTorch /predict/ocr-label 识图分析失败: {}", e.getMessage());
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
            if (detail != null && detail.isTextual() && !detail.asText().isBlank()) {
                return detail.asText();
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
            ResponseEntity<ModelMetricsVO> resp = restTemplate.getForEntity(
                    baseUrl + "/metrics", ModelMetricsVO.class);
            if (resp.getStatusCode().is2xxSuccessful() && resp.getBody() != null) {
                return resp.getBody();
            }
        } catch (Exception e) {
            log.debug("PyTorch /metrics 暂不可用，尝试读取本地离线训练指标: {}", e.getMessage());
        }
        return null;
    }
}
