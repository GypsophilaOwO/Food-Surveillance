package com.campus.foodsurveillance.ml;

import com.campus.foodsurveillance.dto.StallInspectionCheckDTO;
import com.campus.foodsurveillance.vo.EpochMetricVO;
import com.campus.foodsurveillance.vo.MlPredictionResultVO;
import com.campus.foodsurveillance.vo.ModelBenchmarkVO;
import com.campus.foodsurveillance.vo.ModelMetricsVO;
import com.campus.foodsurveillance.vo.OcrScanResultVO;
import com.campus.foodsurveillance.vo.TokenAttentionVO;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.annotation.PostConstruct;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import java.io.File;
import java.util.*;

/**
 * 食品安全隐患 智能推理引擎
 * 主引擎: PyTorch 多模态 FT-Transformer 深度学习微服务 (基于 Open Food Facts + NYC DOHMH + Chicago 真实数据集)
 * 兜底策略: 当 Python 微服务离线时自动降级为确定性毒理学规则评分引擎
 */
@Slf4j
@Component
public class MlInferenceEngine {

    private final ObjectMapper objectMapper = new ObjectMapper();
    private final DlServiceClient dlServiceClient;

    private ModelMetricsVO offlineDlMetrics;
    private volatile boolean forceRuleFallback = false;

    private static final String[] CLASSES = {"SAFE", "LOW_RISK", "MEDIUM_RISK", "HIGH_HAZARD"};
    private static final String[] CLASS_DESC = {
            "【绿色安全】各项生化指标正常，无交叉冲突",
            "【低度关注】含微量添加剂或低度过敏风险，建议适量食用",
            "【中度隐患】存在明显配伍禁忌、代谢冲突或储运隐患，需加强排查",
            "【高危警报】命中强致癌/中毒生化交叉反应或致命过敏原，严禁加工或食用！"
    };

    public MlInferenceEngine() {
        this.dlServiceClient = null;
    }

    @Autowired
    public MlInferenceEngine(DlServiceClient dlServiceClient) {
        this.dlServiceClient = dlServiceClient;
    }

    public void setForceRuleFallback(boolean forceRuleFallback) {
        this.forceRuleFallback = forceRuleFallback;
    }

    public boolean isForceRuleFallback() {
        return forceRuleFallback;
    }

    @PostConstruct
    public void init() {
        loadOfflineDlMetrics();
        log.info("MlInferenceEngine initialized (Primary: PyTorch MultimodalFTTransformer via DlServiceClient, Fallback: ToxicologyRuleEngine)");
    }

    private void loadOfflineDlMetrics() {
        try {
            File foodFile = new File("dl_service/artifacts/food_metrics.json");
            File inspFile = new File("dl_service/artifacts/inspection_metrics.json");
            if (!foodFile.exists()) {
                return;
            }
            JsonNode foodRoot = objectMapper.readTree(foodFile);
            JsonNode inspRoot = inspFile.exists() ? objectMapper.readTree(inspFile) : null;

            JsonNode flagship = foodRoot.path("flagship_model");
            Map<String, Double> featAttns = new LinkedHashMap<>();
            foodRoot.path("global_feature_attentions").fields().forEachRemaining(
                    e -> featAttns.put(e.getKey(), e.getValue().asDouble())
            );

            List<List<Integer>> cm = new ArrayList<>();
            for (JsonNode row : flagship.path("confusion_matrix")) {
                List<Integer> rowList = new ArrayList<>();
                for (JsonNode cell : row) {
                    rowList.add(cell.asInt());
                }
                cm.add(rowList);
            }

            List<EpochMetricVO> history = new ArrayList<>();
            for (JsonNode h : foodRoot.path("training_history")) {
                history.add(EpochMetricVO.builder()
                        .epoch(h.path("epoch").asInt())
                        .trainLoss(h.path("train_loss").asDouble())
                        .valLoss(h.path("val_loss").asDouble())
                        .valAccuracy(h.path("val_accuracy").asDouble())
                        .valF1(h.path("val_f1").asDouble())
                        .build());
            }

            List<ModelBenchmarkVO> benchmarks = new ArrayList<>();
            for (JsonNode b : foodRoot.path("benchmarks")) {
                benchmarks.add(ModelBenchmarkVO.builder()
                        .modelName(b.path("model_name").asText())
                        .datasetDomain("Open Food Facts (食品成分/添加剂)")
                        .accuracy(b.path("accuracy").asDouble())
                        .macroF1(b.path("macro_f1").asDouble())
                        .rocAuc(b.path("roc_auc").asDouble())
                        .latencyMs(b.path("latency_ms").asDouble())
                        .build());
            }
            if (inspRoot != null) {
                for (JsonNode b : inspRoot.path("benchmarks")) {
                    benchmarks.add(ModelBenchmarkVO.builder()
                            .modelName(b.path("model_name").asText())
                            .datasetDomain("NYC + Chicago (餐饮巡检)")
                            .accuracy(b.path("accuracy").asDouble())
                            .macroF1(b.path("macro_f1").asDouble())
                            .rocAuc(b.path("roc_auc").asDouble())
                            .latencyMs(b.path("latency_ms").asDouble())
                            .build());
                }
            }

            @SuppressWarnings("unchecked")
            Map<String, Object> auxTasks = objectMapper.convertValue(foodRoot.path("aux_tasks"), Map.class);
            @SuppressWarnings("unchecked")
            Map<String, Object> crossCity = inspRoot != null
                    ? objectMapper.convertValue(inspRoot.path("cross_city_generalization"), Map.class)
                    : Collections.emptyMap();

            String datasetSource = foodRoot.path("dataset_source").asText("")
                    + (inspRoot != null ? " | " + inspRoot.path("dataset_source").asText("") : "");

            Map<String, Object> domainBreakdown = new LinkedHashMap<>();
            JsonNode domainNode = foodRoot.path("domain_breakdown");
            if (domainNode.isObject()) {
                domainNode.fields().forEachRemaining(entry -> {
                    JsonNode v = entry.getValue();
                    Map<String, Object> item = new LinkedHashMap<>();
                    item.put("samples", v.path("samples").asInt(0));
                    item.put("accuracy", v.path("accuracy").asDouble(0.0));
                    double mf1 = v.has("macroF1") ? v.path("macroF1").asDouble(0.0) : v.path("macro_f1").asDouble(0.0);
                    double auc = v.has("rocAuc") ? v.path("rocAuc").asDouble(0.0) : v.path("roc_auc").asDouble(0.0);
                    item.put("macroF1", mf1);
                    item.put("rocAuc", auc);
                    domainBreakdown.put(entry.getKey(), item);
                });
            }

            Map<String, Object> domainModels = new LinkedHashMap<>();
            File usFile = new File("dl_service/artifacts/food_us_metrics.json");
            File cnFile = new File("dl_service/artifacts/food_cn_metrics.json");
            JsonNode usNode = usFile.exists() ? objectMapper.readTree(usFile) : foodRoot.path("domain_models").path("US");
            JsonNode cnNode = cnFile.exists() ? objectMapper.readTree(cnFile) : foodRoot.path("domain_models").path("CN");
            if (usNode != null && usNode.isObject() && !usNode.isEmpty()) {
                domainModels.put("US", parseDomainMetricsNode(usNode, "Open Food Facts (美方独立域)"));
            }
            if (cnNode != null && cnNode.isObject() && !cnNode.isEmpty()) {
                domainModels.put("CN", parseDomainMetricsNode(cnNode, "中国食物成分与菜谱 (中方独立域)"));
            }

            File ocrKvFile = new File("dl_service/artifacts/ocr_kv_metrics.json");
            File extBaseFile = new File("dl_service/artifacts/external_audit_baseline.json");
            File extUpgFile = new File("dl_service/artifacts/external_audit_upgraded.json");
            Map<String, Object> ocrKvMap = ocrKvFile.exists() ? convertMapIfPresent(objectMapper.readTree(ocrKvFile)) : null;
            Map<String, Object> extAuditMap = null;
            if (extBaseFile.exists() || extUpgFile.exists()) {
                extAuditMap = new LinkedHashMap<>();
                if (extBaseFile.exists()) {
                    extAuditMap.put("baseline", convertMapIfPresent(objectMapper.readTree(extBaseFile)));
                }
                if (extUpgFile.exists()) {
                    extAuditMap.put("upgraded", convertMapIfPresent(objectMapper.readTree(extUpgFile)));
                }
            }

            offlineDlMetrics = ModelMetricsVO.builder()
                    .modelName("MultimodalFTTransformer (CN + US Dual-Domain · 8-Paper Scientific Architecture)")
                    .version("3.0.0-Scientific")
                    .framework("PyTorch Multimodal FT-Transformer + MiniLM + XGBoost")
                    .accuracy(flagship.path("accuracy").asDouble(0.9029))
                    .macroF1(flagship.path("macro_f1").asDouble(0.9074))
                    .rocAuc(flagship.path("roc_auc").asDouble(0.9858))
                    .nEstimators(3)
                    .datasetSource(datasetSource)
                    .featureImportances(featAttns)
                    .confusionMatrix(cm)
                    .trainingHistory(history)
                    .benchmarkComparisons(benchmarks)
                    .auxTasks(auxTasks)
                    .crossCityGeneralization(crossCity)
                    .domainBreakdown(domainBreakdown)
                    .domainModels(domainModels)
                    .calibration(convertMapIfPresent(foodRoot.path("calibration")))
                    .conformal(convertMapIfPresent(foodRoot.path("conformal")))
                    .allergenCrc(convertMapIfPresent(foodRoot.path("allergen_crc")))
                    .explainabilityValidation(convertExplainabilityNode(foodRoot.path("explainability_validation")))
                    .semevalHierarchical(convertMapIfPresent(foodRoot.path("semeval_hierarchical")))
                    .negationStressTest(convertMapIfPresent(foodRoot.path("negation_stress_test")))
                    .ablationStudies(convertMapIfPresent(foodRoot.path("ablation_studies")))
                    .inspectionCalibration(inspRoot != null ? convertMapIfPresent(inspRoot.path("calibration")) : null)
                    .inspectionConformal(inspRoot != null ? convertMapIfPresent(inspRoot.path("conformal")) : null)
                    .semanticEncoder(convertMapIfPresent(foodRoot.path("semantic_encoder")))
                    .ensembleFusion(convertMapIfPresent(foodRoot.path("ensemble_fusion")))
                    .inspectionEnsembleFusion(inspRoot != null ? convertMapIfPresent(inspRoot.path("ensemble_fusion")) : null)
                    .ocrKvMetrics(ocrKvMap)
                    .externalAudit(extAuditMap)
                    .build();
        } catch (Exception e) {
            log.warn("Could not load offline DL metrics artifacts: {}", e.getMessage());
        }
    }

    private Map<String, Object> parseDomainMetricsNode(JsonNode root, String domainLabel) {
        JsonNode fl = root.path("flagship_model");
        Map<String, Object> map = new LinkedHashMap<>();
        map.put("domainCode", root.path("domain_code").asText(""));
        map.put("modelName", fl.path("model_name").asText("MultimodalFTTransformer"));
        map.put("datasetSource", root.path("dataset_source").asText(domainLabel));
        map.put("trainSamples", root.path("train_samples").asInt(0));
        map.put("valSamples", root.path("val_samples").asInt(0));
        map.put("testSamples", root.path("test_samples").asInt(0));
        map.put("accuracy", fl.path("accuracy").asDouble(0.0));
        map.put("macroF1", fl.path("macro_f1").asDouble(0.0));
        map.put("rocAuc", fl.path("roc_auc").asDouble(0.0));

        List<List<Integer>> dCm = new ArrayList<>();
        for (JsonNode row : fl.path("confusion_matrix")) {
            List<Integer> rowList = new ArrayList<>();
            for (JsonNode cell : row) {
                rowList.add(cell.asInt());
            }
            dCm.add(rowList);
        }
        map.put("confusionMatrix", dCm);

        List<EpochMetricVO> dHist = new ArrayList<>();
        for (JsonNode h : root.path("training_history")) {
            dHist.add(EpochMetricVO.builder()
                    .epoch(h.path("epoch").asInt())
                    .trainLoss(h.path("train_loss").asDouble())
                    .valLoss(h.path("val_loss").asDouble())
                    .valAccuracy(h.path("val_accuracy").asDouble())
                    .valF1(h.path("val_f1").asDouble())
                    .build());
        }
        map.put("trainingHistory", dHist);

        List<ModelBenchmarkVO> dBms = new ArrayList<>();
        for (JsonNode b : root.path("benchmarks")) {
            dBms.add(ModelBenchmarkVO.builder()
                    .modelName(b.path("model_name").asText())
                    .datasetDomain(domainLabel)
                    .accuracy(b.path("accuracy").asDouble())
                    .macroF1(b.path("macro_f1").asDouble())
                    .rocAuc(b.path("roc_auc").asDouble())
                    .latencyMs(b.path("latency_ms").asDouble())
                    .build());
        }
        map.put("benchmarkComparisons", dBms);

        Map<String, Double> dFeats = new LinkedHashMap<>();
        root.path("global_feature_attentions").fields().forEachRemaining(
                e -> dFeats.put(e.getKey(), e.getValue().asDouble())
        );
        map.put("featureImportances", dFeats);

        @SuppressWarnings("unchecked")
        Map<String, Object> dAux = objectMapper.convertValue(root.path("aux_tasks"), Map.class);
        map.put("auxTasks", dAux != null ? dAux : Collections.emptyMap());
        map.put("calibration", convertMapIfPresent(root.path("calibration")));
        map.put("conformal", convertMapIfPresent(root.path("conformal")));
        map.put("allergenCrc", convertMapIfPresent(root.path("allergen_crc")));
        map.put("explainabilityValidation", convertExplainabilityNode(root.path("explainability_validation")));
        map.put("semevalHierarchical", convertMapIfPresent(root.path("semeval_hierarchical")));
        map.put("negationStressTest", convertMapIfPresent(root.path("negation_stress_test")));
        map.put("ablationStudies", convertMapIfPresent(root.path("ablation_studies")));
        map.put("semanticEncoder", convertMapIfPresent(root.path("semantic_encoder")));
        map.put("ensembleFusion", convertMapIfPresent(root.path("ensemble_fusion")));
        return map;
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> convertMapIfPresent(JsonNode node) {
        if (node == null || node.isMissingNode() || node.isNull() || !node.isObject()) {
            return null;
        }
        return objectMapper.convertValue(node, Map.class);
    }

    private Map<String, Object> convertExplainabilityNode(JsonNode node) {
        Map<String, Object> m = convertMapIfPresent(node);
        return m;
    }

    /**
     * 调用 PyTorch 多模态深度学习微服务进行菜品/套餐评估（离线时自动降级毒理规则评估）
     */
    public MlPredictionResultVO predictDish(
            String dishName,
            String category,
            List<String> ingredients,
            MlFeatureVector featureVector,
            boolean containsRaw,
            Double storageHours,
            Double envTemp,
            String extraText) {
        return predictDish(dishName, category, ingredients, featureVector, containsRaw, storageHours, envTemp, extraText, null);
    }

    public MlPredictionResultVO predictDish(
            String dishName,
            String category,
            List<String> ingredients,
            MlFeatureVector featureVector,
            boolean containsRaw,
            Double storageHours,
            Double envTemp,
            String extraText,
            String dataDomain) {
        String resolvedDomain = resolveFallbackDomain(dataDomain, dishName, extraText);
        if (!forceRuleFallback && dlServiceClient != null) {
            MlPredictionResultVO dlResult = dlServiceClient.predictDish(
                    dishName, category, ingredients, featureVector, containsRaw, storageHours, envTemp, extraText, resolvedDomain);
            if (dlResult != null) {
                if (dlResult.getRoutedDomain() == null || dlResult.getRoutedDomain().isBlank()) {
                    dlResult.setRoutedDomain(resolvedDomain);
                }
                return dlResult;
            }
        }
        MlPredictionResultVO fallback = predict(featureVector);
        fallback.setRoutedDomain(resolvedDomain);
        return fallback;
    }

    private String resolveFallbackDomain(String dataDomain, String dishName, String extraText) {
        if (dataDomain != null && ("CN".equalsIgnoreCase(dataDomain.trim()) || "US".equalsIgnoreCase(dataDomain.trim()))) {
            return dataDomain.trim().toUpperCase(Locale.ROOT);
        }
        String combined = (dishName != null ? dishName : "") + " " + (extraText != null ? extraText : "");
        if (combined.toLowerCase(Locale.ROOT).contains("off-")) {
            return "US";
        }
        long cjkCount = combined.chars().filter(ch -> ch >= 0x4E00 && ch <= 0x9FFF).count();
        return cjkCount >= 2 ? "CN" : "US";
    }

    /**
     * 调用 PyTorch 餐饮巡检多模态模型（支持 NYC + Chicago 违规语义解析与档口历史风险联合预测）
     */
    public MlPredictionResultVO predictStallInspection(StallInspectionCheckDTO dto) {
        if (!forceRuleFallback && dlServiceClient != null) {
            MlPredictionResultVO dlResult = dlServiceClient.predictInspection(dto);
            if (dlResult != null) {
                return dlResult;
            }
        }
        String text = dto.getViolationText() != null ? dto.getViolationText().toLowerCase(Locale.ROOT) : "";
        double score = dto.getPrevAvgRiskScore() != null ? dto.getPrevAvgRiskScore() : 20.0;
        if (text.contains("蟑螂") || text.contains("鼠") || text.contains("roach") || text.contains("mice")
                || text.contains("交叉污染") || text.contains("contamination") || text.contains("未熟")) {
            score = Math.max(score, 82.0);
        } else if (text.contains("温控") || text.contains("超时") || text.contains("temperature") || text.contains("冷藏")) {
            score = Math.max(score, 62.0);
        } else if (text.contains("无违规") || text.contains("合格") || text.contains("no violations")) {
            score = Math.min(score, 15.0);
        }
        int idx = score >= 75 ? 3 : (score >= 50 ? 2 : (score >= 25 ? 1 : 0));
        Map<String, Double> probs = new LinkedHashMap<>();
        for (int i = 0; i < CLASSES.length; i++) {
            probs.put(CLASSES[i], i == idx ? 0.82 : 0.06);
        }
        return MlPredictionResultVO.builder()
                .predictedLevel(CLASSES[idx])
                .levelDescription(CLASS_DESC[idx])
                .confidence(0.82)
                .riskScore(Math.round(score * 10.0) / 10.0)
                .criticalProbability(score >= 50 ? 0.75 : 0.15)
                .classProbabilities(probs)
                .modelArchitecture("InspectionRuleFallback (Offline)")
                .featureAttentions(Map.of("历史平均风险分", 0.45, "历史关键违规率", 0.35, "基础风险等级", 0.20))
                .tokenAttentions(Collections.singletonList(
                        TokenAttentionVO.builder().token("fallback").zhHint("本地规则降级").weight(1.0).build()))
                .build();
    }

    public ModelMetricsVO getModelMetrics() {
        if (dlServiceClient != null) {
            ModelMetricsVO liveMetrics = dlServiceClient.fetchMetrics();
            if (liveMetrics != null) {
                return liveMetrics;
            }
        }
        if (offlineDlMetrics != null) {
            return offlineDlMetrics;
        }
        return ModelMetricsVO.builder()
                .modelName("MultimodalFTTransformer (Food + Inspection Dual-Engine)")
                .version("2.0.0-PyTorch")
                .framework("PyTorch Multimodal FT-Transformer + Cross-Attention")
                .build();
    }

    public Map<String, Object> getDlServiceHealth() {
        if (forceRuleFallback) {
            return Map.of(
                    "status", "RULE_FALLBACK",
                    "forceRuleFallback", true,
                    "reason", "管理员已启用本地毒理规则容灾演练模式"
            );
        }
        if (dlServiceClient == null) {
            return Map.of("status", "LOCAL_ONLY", "forceRuleFallback", false);
        }
        Map<String, Object> raw = new LinkedHashMap<>(dlServiceClient.checkHealth());
        raw.put("forceRuleFallback", false);
        return raw;
    }

    public OcrScanResultVO scanFoodLabelImage(byte[] imageBytes, String filename) {
        if (dlServiceClient != null) {
            OcrScanResultVO live = dlServiceClient.scanLabelImage(imageBytes, filename);
            if (live != null) {
                return live;
            }
        }
        return null;
    }

    /**
     * 毒理学规则兜底评估（当 PyTorch 微服务未启用或离线时使用）
     */
    public MlPredictionResultVO predict(MlFeatureVector featureVector) {
        double[] aggregateProbabilities = new double[CLASSES.length];
        double heuristicRisk = (featureVector.getMaxCrossSeverity() != null ? featureVector.getMaxCrossSeverity() * 25 : 0)
                + (featureVector.getUserAllergenMatch() != null ? featureVector.getUserAllergenMatch() * 35 : 0)
                + (featureVector.getCrossRuleHits() != null ? featureVector.getCrossRuleHits() * 10 : 0)
                + (featureVector.getRawIngredientFlag() != null && featureVector.getRawIngredientFlag() > 0.5
                && featureVector.getStorageTempRisk() != null && featureVector.getStorageTempRisk() >= 6.0 ? 25.0 : 0.0);

        if (heuristicRisk >= 60) {
            aggregateProbabilities[3] = 0.90; aggregateProbabilities[2] = 0.08; aggregateProbabilities[1] = 0.02;
        } else if (heuristicRisk >= 35) {
            aggregateProbabilities[2] = 0.75; aggregateProbabilities[1] = 0.20; aggregateProbabilities[0] = 0.05;
        } else if (heuristicRisk >= 15) {
            aggregateProbabilities[1] = 0.70; aggregateProbabilities[0] = 0.25; aggregateProbabilities[2] = 0.05;
        } else {
            aggregateProbabilities[0] = 0.85; aggregateProbabilities[1] = 0.12; aggregateProbabilities[2] = 0.03;
        }

        int bestClassIdx = 0;
        double maxProb = -1.0;
        for (int c = 0; c < CLASSES.length; c++) {
            if (aggregateProbabilities[c] > maxProb) {
                maxProb = aggregateProbabilities[c];
                bestClassIdx = c;
            }
        }

        double riskScore = aggregateProbabilities[0] * 10.0 +
                aggregateProbabilities[1] * 35.0 +
                aggregateProbabilities[2] * 65.0 +
                aggregateProbabilities[3] * 95.0;

        Map<String, Double> probMap = new LinkedHashMap<>();
        for (int c = 0; c < CLASSES.length; c++) {
            probMap.put(CLASSES[c], Math.round(aggregateProbabilities[c] * 1000.0) / 1000.0);
        }

        return MlPredictionResultVO.builder()
                .predictedLevel(CLASSES[bestClassIdx])
                .levelDescription(CLASS_DESC[bestClassIdx])
                .confidence(Math.round(maxProb * 1000.0) / 1000.0)
                .riskScore(Math.round(riskScore * 10.0) / 10.0)
                .classProbabilities(probMap)
                .featureVector(featureVector.toMap())
                .modelArchitecture("ToxicologyRuleFallback")
                .featureAttentions(offlineDlMetrics != null ? offlineDlMetrics.getFeatureImportances() : Collections.emptyMap())
                .build();
    }
}
