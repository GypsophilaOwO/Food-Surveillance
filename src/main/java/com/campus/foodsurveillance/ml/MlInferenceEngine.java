package com.campus.foodsurveillance.ml;

import com.campus.foodsurveillance.dto.StallInspectionCheckDTO;
import com.campus.foodsurveillance.vo.EpochMetricVO;
import com.campus.foodsurveillance.vo.MlPredictionResultVO;
import com.campus.foodsurveillance.vo.ModelBenchmarkVO;
import com.campus.foodsurveillance.vo.ModelMetricsVO;
import com.campus.foodsurveillance.vo.OcrScanResultVO;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.annotation.PostConstruct;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import java.io.File;
import java.util.*;
import java.util.regex.Pattern;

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
    private static final String FALLBACK_NOTICE = "本次使用离线规则估分，请人工核验现场和原始资料。";
    // 仅去掉明确否定的短语，不能把后半句的独立问题一起豁免。
    private static final Pattern CLEAN_INSPECTION = Pattern.compile(
            "(?:未发现|未见|未检出|无)\\s*(?:任何)?(?:(?:生熟)?交叉污染|污染|生熟混放|蟑螂|老鼠|鼠迹|虫害|温控异常|温度超标|违规)"
            + "|(?:交叉污染|鼠迹|蟑螂|虫害)\\s*(?:未检出|未发现|未见)"
            + "|(?:(?:冷藏|冷冻|保温)(?:设备|温度|温控)?|温控)(?:运行|工作)?(?:正常|合格|达标)(?!率)"
            + "|冷藏温度[0-8](?:\\.\\d+)?\\s*[℃°c]|防鼠网防蝇帘正常|检查合格|检测合格|复核安全"
            + "|\\b(?:no(?: evidence of)?|without)\\s+(?:cross[- ]contamination|contamination|mice|rodents|roaches|pests|violations)\\b");
    private static final Pattern MAJOR_VIOLATION = Pattern.compile(
            "蟑螂|老鼠|鼠迹|鼠患|虫害|生熟混放|生熟砧板混用|交叉污染|未熟|未烧熟|"
            + "\\b(?:roaches|roach|mice|rodents|contamination|undercooked)\\b");
    private static final Pattern OTHER_VIOLATION = Pattern.compile(
            "温控|温度异常|冷藏温度\\s*[-+]?\\d|故障|停机|损坏|积水|未加盖|不当|污渍|不到位|"
            + "超时|未冷藏|不合格|违规|未达标|超标|不正常|temperature|improper storage|malfunction|broken");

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
            File usFile = new File("dl_service/artifacts/food_us_metrics.json");
            File cnFile = new File("dl_service/artifacts/food_cn_metrics.json");
            JsonNode combined = foodFile.exists() ? objectMapper.readTree(foodFile) : objectMapper.createObjectNode();
            JsonNode usNode = usFile.exists() ? objectMapper.readTree(usFile) : combined.path("domain_models").path("US");
            if (usNode.isMissingNode() && "US".equals(combined.path("domain_code").asText())) usNode = combined;
            JsonNode cnNode = cnFile.exists() ? objectMapper.readTree(cnFile) : combined.path("domain_models").path("CN");
            JsonNode foodRoot = isDomain(usNode, "US") ? usNode : objectMapper.createObjectNode();
            JsonNode inspRoot = inspFile.exists() ? objectMapper.readTree(inspFile) : null;

            JsonNode flagship = foodRoot.path("flagship_model");
            Map<String, String> featZh = Map.ofEntries(
                    Map.entry("additives_n", "食品添加剂总数"),
                    Map.entry("high_concern_additives", "高关注毒理添加剂数"),
                    Map.entry("additive_stack_index", "添加剂叠加风险指数"),
                    Map.entry("cross_rule_hits", "交叉毒理冲突命中数"),
                    Map.entry("max_cross_severity", "最高冲突严重度"),
                    Map.entry("sugars_100g", "含糖量(g/100g)"),
                    Map.entry("sodium_100g", "含钠量(g/100g)"),
                    Map.entry("fat_100g", "脂肪含量(g/100g)"),
                    Map.entry("saturated_fat_100g", "饱和脂肪(g/100g)"),
                    Map.entry("proteins_100g", "蛋白质(g/100g)"),
                    Map.entry("energy_kcal_100g", "能量(kcal/100g)"),
                    Map.entry("allergen_count", "致敏原命中数"),
                    Map.entry("ingredient_count", "配料总项数"),
                    Map.entry("category_group", "食品品类分组"),
                    Map.entry("nova_group", "NOVA加工深度等级"),
                    Map.entry("contains_raw", "生鲜/未充分熟化标识"),
                    Map.entry("storage_hours", "现场存放时长"),
                    Map.entry("env_temp", "环境温度")
            );
            Map<String, Double> featAttns = new LinkedHashMap<>();
            foodRoot.path("global_feature_attentions").properties().forEach(
                    e -> featAttns.put(featZh.getOrDefault(e.getKey(), e.getKey()), e.getValue().asDouble())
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
                        .accuracy(ratio(b.path("accuracy")))
                        .macroF1(ratio(b.path("macro_f1")))
                        .rocAuc(ratio(b.path("roc_auc")))
                        .latencyMs(b.path("latency_ms").asDouble())
                        .build());
            }
            if (inspRoot != null) {
                for (JsonNode b : inspRoot.path("benchmarks")) {
                    benchmarks.add(ModelBenchmarkVO.builder()
                            .modelName(b.path("model_name").asText())
                            .datasetDomain("NYC + Chicago (餐饮巡检)")
                            .accuracy(ratio(b.path("accuracy")))
                            .macroF1(ratio(b.path("macro_f1")))
                            .rocAuc(ratio(b.path("roc_auc")))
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
            JsonNode domainNode = combined.path("domain_breakdown");
            if (domainNode.isObject()) {
                domainNode.properties().forEach(entry -> {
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
            if (isDomain(usNode, "US")) {
                domainModels.put("US", parseDomainMetricsNode(usNode, "Open Food Facts (美方独立域)"));
            }
            if (isDomain(cnNode, "CN")) {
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
                    .accuracy(ratio(flagship.path("accuracy")))
                    .macroF1(ratio(flagship.path("macro_f1")))
                    .rocAuc(ratio(flagship.path("roc_auc")))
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
                    .inspectionBaselineAccuracy(inspRoot == null ? null : ratio(inspRoot.path("flagship_model").path("accuracy")))
                    .inspectionTestSamples(inspRoot == null ? null : samples(inspRoot.path("test_samples")))
                    .inspectionEnsembleFusion(inspRoot != null ? convertMapIfPresent(inspRoot.path("ensemble_fusion")) : null)
                    .ocrKvMetrics(ocrKvMap)
                    .externalAudit(extAuditMap)
                    .build();
        } catch (Exception e) {
            log.warn("Could not load offline DL metrics artifacts: {}", e.getMessage());
        }
    }

    private static boolean isDomain(JsonNode node, String code) {
        return node != null && node.isObject() && !node.isEmpty() && code.equals(node.path("domain_code").asText(code));
    }

    private static Double ratio(JsonNode node) {
        return node.isNumber() && node.asDouble() >= 0 && node.asDouble() <= 1 ? node.asDouble() : null;
    }

    private static Integer samples(JsonNode node) {
        return node.isIntegralNumber() && node.canConvertToInt() && node.intValue() >= 0 ? node.intValue() : null;
    }

    private Map<String, Object> parseDomainMetricsNode(JsonNode root, String domainLabel) {
        JsonNode fl = root.path("flagship_model");
        Map<String, Object> map = new LinkedHashMap<>();
        map.put("domainCode", root.path("domain_code").asText(""));
        map.put("modelName", fl.path("model_name").asText("MultimodalFTTransformer"));
        map.put("datasetSource", root.path("dataset_source").asText(domainLabel));
        map.put("trainSamples", root.path("train_samples").asInt(0));
        map.put("valSamples", root.path("val_samples").asInt(0));
        map.put("testSamples", samples(root.path("test_samples")));
        map.put("accuracy", ratio(fl.path("accuracy")));
        map.put("macroF1", ratio(fl.path("macro_f1")));
        map.put("rocAuc", ratio(fl.path("roc_auc")));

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
                    .accuracy(ratio(b.path("accuracy")))
                    .macroF1(ratio(b.path("macro_f1")))
                    .rocAuc(ratio(b.path("roc_auc")))
                    .latencyMs(b.path("latency_ms").asDouble())
                    .build());
        }
        map.put("benchmarkComparisons", dBms);

        Map<String, Double> dFeats = new LinkedHashMap<>();
        root.path("global_feature_attentions").properties().forEach(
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
        String text = java.text.Normalizer.normalize(Objects.toString(dto.getViolationText(), ""),
                java.text.Normalizer.Form.NFKC).strip().toLowerCase(Locale.ROOT).replaceAll("\\s+", " ");
        if (!text.matches(".*[a-z0-9一-鿿].*") || MISSING_DESCRIPTIONS.contains(text.replaceAll("^[ .。!;,:]+|[ .。!;,:]+$", ""))) {
            throw new IllegalArgumentException("巡检描述缺失或仅含占位文字，无法自动定级。请核对原始记录并补充现场描述。");
        }
        if (!forceRuleFallback && dlServiceClient != null) {
            MlPredictionResultVO dlResult = dlServiceClient.predictInspection(dto);
            if (dlResult != null) {
                return dlResult;
            }
        }
        double score = dto.getPrevAvgRiskScore() != null ? dto.getPrevAvgRiskScore() : 20.0;
        String remaining = CLEAN_INSPECTION.matcher(text).replaceAll(" ");
        if (MAJOR_VIOLATION.matcher(remaining).find()) {
            score = Math.max(score, 82.0);
        } else if (OTHER_VIOLATION.matcher(remaining).find()) {
            score = Math.max(score, 62.0);
        } else if (!remaining.equals(text) && !remaining.matches(".*[\\p{L}\\d].*")) {
            score = Math.min(score, 15.0);
        }
        int idx = score >= 75 ? 3 : (score >= 50 ? 2 : (score >= 25 ? 1 : 0));
        return MlPredictionResultVO.builder()
                .predictedLevel(CLASSES[idx])
                .levelDescription(FALLBACK_NOTICE)
                .needsHumanReview(true)
                .riskScore(Math.round(score * 10.0) / 10.0)
                .modelArchitecture("InspectionRuleFallback (Offline)")
                .modelVersion("inspection-rules/1")
                .build();
    }

    private static final Set<String> MISSING_DESCRIPTIONS = Set.of(
            "no violations recorded during routine inspection", "[description unavailable]",
            "unknown", "na", "n/a", "none", "null", "nan", "无", "暂无", "未知", "无记录", "无描述",
            "待补充", "未填写", "未提供", "缺失", "未记录", "描述缺失", "暂无记录", "暂无描述");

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

    public OcrScanResultVO scanFoodLabelText(String text) {
        return dlServiceClient == null ? null : dlServiceClient.scanLabelText(text);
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
        double storageRiskBonus = 0.0;
        if (featureVector.getStorageTempRisk() != null) {
            boolean isRaw = featureVector.getRawIngredientFlag() != null && featureVector.getRawIngredientFlag() > 0.5;
            if (isRaw && featureVector.getStorageTempRisk() >= 6.0) {
                storageRiskBonus = 25.0;
            } else if (featureVector.getStorageTempRisk() >= 8.0) {
                storageRiskBonus = 22.0;
            } else if (featureVector.getStorageTempRisk() >= 5.5) {
                storageRiskBonus = 15.0;
            }
        }
        double heuristicRisk = (featureVector.getMaxCrossSeverity() != null ? featureVector.getMaxCrossSeverity() * 25 : 0)
                + (featureVector.getUserAllergenMatch() != null ? featureVector.getUserAllergenMatch() * 35 : 0)
                + (featureVector.getCrossRuleHits() != null ? featureVector.getCrossRuleHits() * 10 : 0)
                + storageRiskBonus;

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

        return MlPredictionResultVO.builder()
                .predictedLevel(CLASSES[bestClassIdx])
                .levelDescription(FALLBACK_NOTICE)
                .needsHumanReview(true)
                .riskScore(Math.round(riskScore * 10.0) / 10.0)
                .featureVector(featureVector.toMap())
                .modelArchitecture("ToxicologyRuleFallback")
                .modelVersion("dish-rules/1")
                .build();
    }
}
