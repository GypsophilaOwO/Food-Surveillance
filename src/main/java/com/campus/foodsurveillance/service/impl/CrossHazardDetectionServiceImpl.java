package com.campus.foodsurveillance.service.impl;

import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.dto.DishCheckDTO;
import com.campus.foodsurveillance.dto.MultiDishCrossCheckDTO;
import com.campus.foodsurveillance.exception.ResourceNotFoundException;
import com.campus.foodsurveillance.mapper.CrossHazardRuleMapper;
import com.campus.foodsurveillance.mapper.DrugFoodConflictMapper;
import com.campus.foodsurveillance.mapper.FoodAdditiveStandardMapper;
import com.campus.foodsurveillance.mapper.FoodDishMapper;
import com.campus.foodsurveillance.mapper.FoodHazardControlGuideMapper;
import com.campus.foodsurveillance.mapper.FoodIngredientMapper;
import com.campus.foodsurveillance.ml.MlFeatureVector;
import com.campus.foodsurveillance.ml.MlInferenceEngine;
import com.campus.foodsurveillance.model.*;
import com.campus.foodsurveillance.service.CanteenStallService;
import com.campus.foodsurveillance.service.CrossHazardDetectionService;
import com.campus.foodsurveillance.service.DishIngredientRelationService;
import com.campus.foodsurveillance.service.FileStorageService;
import com.campus.foodsurveillance.service.UserHealthProfileService;
import com.campus.foodsurveillance.vo.CrossHazardDetailVO;
import com.campus.foodsurveillance.vo.DishSafetyReportVO;
import com.campus.foodsurveillance.vo.InspectionEvidenceVO.RecipeInput;
import com.campus.foodsurveillance.vo.DrugConflictMatchVO;
import com.campus.foodsurveillance.vo.MlPredictionResultVO;
import com.campus.foodsurveillance.vo.OcrScanResultVO;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

import java.util.*;
import java.util.stream.Collectors;

@Slf4j
@Service
public class CrossHazardDetectionServiceImpl implements CrossHazardDetectionService {
    private static final Set<String> EMPTY_PROFILE_ITEMS = Set.of("无", "没有", "暂无", "none", "null");
    @org.springframework.beans.factory.annotation.Value("${food.public-site:false}")
    private boolean publicSite;


    private final FoodDishMapper dishMapper;
    private final FoodIngredientMapper ingredientMapper;
    private final CrossHazardRuleMapper crossRuleMapper;
    private final DishIngredientRelationService relationService;
    private final CanteenStallService stallService;
    private final MlInferenceEngine mlInferenceEngine;
    private final FileStorageService fileStorageService;
    private final FoodHazardControlGuideMapper hazardControlGuideMapper;
    private final FoodAdditiveStandardMapper additiveStandardMapper;
    private final UserHealthProfileService userHealthProfileService;
    private final DrugFoodConflictMapper drugFoodConflictMapper;

    public CrossHazardDetectionServiceImpl(
            FoodDishMapper dishMapper,
            FoodIngredientMapper ingredientMapper,
            CrossHazardRuleMapper crossRuleMapper,
            DishIngredientRelationService relationService,
            CanteenStallService stallService,
            MlInferenceEngine mlInferenceEngine,
            FileStorageService fileStorageService) {
        this(dishMapper, ingredientMapper, crossRuleMapper, relationService,
                stallService, mlInferenceEngine, fileStorageService, null, null, null, null);
    }

    public CrossHazardDetectionServiceImpl(
            FoodDishMapper dishMapper,
            FoodIngredientMapper ingredientMapper,
            CrossHazardRuleMapper crossRuleMapper,
            DishIngredientRelationService relationService,
            CanteenStallService stallService,
            MlInferenceEngine mlInferenceEngine,
            FileStorageService fileStorageService,
            FoodHazardControlGuideMapper hazardControlGuideMapper) {
        this(dishMapper, ingredientMapper, crossRuleMapper, relationService,
                stallService, mlInferenceEngine, fileStorageService, hazardControlGuideMapper, null, null, null);
    }

    @Autowired
    public CrossHazardDetectionServiceImpl(
            FoodDishMapper dishMapper,
            FoodIngredientMapper ingredientMapper,
            CrossHazardRuleMapper crossRuleMapper,
            DishIngredientRelationService relationService,
            CanteenStallService stallService,
            MlInferenceEngine mlInferenceEngine,
            FileStorageService fileStorageService,
            FoodHazardControlGuideMapper hazardControlGuideMapper,
            FoodAdditiveStandardMapper additiveStandardMapper,
            UserHealthProfileService userHealthProfileService,
            DrugFoodConflictMapper drugFoodConflictMapper) {
        this.dishMapper = dishMapper;
        this.ingredientMapper = ingredientMapper;
        this.crossRuleMapper = crossRuleMapper;
        this.relationService = relationService;
        this.stallService = stallService;
        this.mlInferenceEngine = mlInferenceEngine;
        this.fileStorageService = fileStorageService;
        this.hazardControlGuideMapper = hazardControlGuideMapper;
        this.additiveStandardMapper = additiveStandardMapper;
        this.userHealthProfileService = userHealthProfileService;
        this.drugFoodConflictMapper = drugFoodConflictMapper;
    }

    @Override
    public DishSafetyReportVO inspectDish(DishCheckDTO dto) {
        Long dishId = dto.getDishId();
        log.info("开始单菜品成分交叉检测: dishId={}, storageHours={}, envTemp={}",
                dishId, dto.getCurrentStorageHours(), dto.getCurrentEnvTemp());
        FoodDish dish = dishMapper.selectById(dishId);
        if (dish == null) {
            log.warn("单菜品成分交叉检测失败, 菜品不存在: dishId={}", dishId);
            throw new ResourceNotFoundException("菜品不存在: " + dishId);
        }

        CanteenStall stall = stallService.getById(dish.getStallId());
        String stallName = stall != null ? stall.getStallName() : "未知档口";

        // 1. 获取所有成分与配方
        List<DishIngredientRelation> relations = relationService.getByDishId(dishId);
        List<Long> ingredientIds = relations.stream().map(DishIngredientRelation::getIngredientId).collect(Collectors.toList());
        List<FoodIngredient> ingredients = ingredientIds.isEmpty() ? Collections.emptyList() : ingredientMapper.selectByIds(ingredientIds);
        Map<Long, FoodIngredient> ingredientMap = ingredients.stream().collect(Collectors.toMap(FoodIngredient::getId, i -> i));

        // 2. 统计成分属性
        int ingredientCount = ingredients.size();
        int additiveCount = (int) ingredients.stream().filter(i -> "食品添加剂".equals(i.getCategory())).count();
        boolean containsRaw = relations.stream().anyMatch(r -> r.getIsRaw() != null && r.getIsRaw() == 1);

        // 3. 成分交叉碰撞检测
        List<CrossHazardRule> matchedRules = findCrossRules(ingredientIds);
        List<CrossHazardDetailVO> crossDetails = new ArrayList<>();
        for (CrossHazardRule rule : matchedRules) {
            FoodIngredient ingA = ingredientMap.get(rule.getIngredientAId());
            FoodIngredient ingB = ingredientMap.get(rule.getIngredientBId());
            crossDetails.add(CrossHazardDetailVO.builder()
                    .ruleName(rule.getRuleName())
                    .ingredientAName(ingA != null ? ingA.getName() : "成分#" + rule.getIngredientAId())
                    .ingredientBName(ingB != null ? ingB.getName() : "成分#" + rule.getIngredientBId())
                    .hazardLevel(rule.getHazardLevel())
                    .ruleCategory(rule.getRuleCategory())
                    .toxicologyMechanism(rule.getToxicologyMechanism())
                    .symptoms(rule.getSymptoms())
                    .preventiveMeasure(rule.getPreventiveMeasure())
                    .sourceStandard(rule.getSourceStandard())
                    .build());
        }

        // 4. 特征抽取并调用 PyTorch 多模态深度学习推理 (离线时自动降级本地集成)
        MlFeatureVector featureVector = extractFeatures(dishId, dto.getCurrentStorageHours(), dto.getCurrentEnvTemp());
        List<String> ingredientNames = ingredients.stream().map(FoodIngredient::getName).collect(Collectors.toList());
        String extraContext = sanitizeExtraContext(dish.getCookingMethod(), dish.getStorageTemp());
        String domain = dish.getDataDomain() != null && !dish.getDataDomain().isBlank()
                ? dish.getDataDomain()
                : (stall != null ? stall.getDataDomain() : null);
        MlPredictionResultVO mlResult = mlInferenceEngine.predictDish(
                dish.getDishName(),
                dish.getCategory(),
                ingredientNames,
                featureVector,
                containsRaw,
                dto.getCurrentStorageHours(),
                dto.getCurrentEnvTemp(),
                extraContext,
                domain
        );

        // 5. 综合安全防范建议生成（融入 Baranyi 微生物预警 + Conformal 保形不确定复核）
        StringBuilder suggestion = new StringBuilder();
        if ("HIGH_HAZARD".equals(mlResult.getPredictedLevel())) {
            suggestion.append("【高危警示】检测到严重成分交叉毒理冲突或致病隐患，建议立即下架整改！");
        } else if ("MEDIUM_RISK".equals(mlResult.getPredictedLevel())) {
            suggestion.append("【中度警惕】存在潜在生化交互影响或存储超时风险，请核查工艺温控并更新配方。");
        } else if ("LOW_RISK".equals(mlResult.getPredictedLevel())) {
            suggestion.append("【低度关注】基础合规，建议在食品标签或配料说明中提示特殊敏感体质消费者。");
        } else {
            suggestion.append("当前已核查项目未命中明显风险。");
        }

        if (mlResult.getMicrobialKinetics() != null && Boolean.TRUE.equals(mlResult.getMicrobialKinetics().get("dangerZoneFlag"))) {
            Object pathogen = mlResult.getMicrobialKinetics().getOrDefault("targetPathogenZh", "食源性微生物");
            Object deltaLog = mlResult.getMicrobialKinetics().getOrDefault("deltaLogCfu", 0.0);
            suggestion.append(" [常温存放提醒] 当前温湿度下").append(pathogen)
                    .append("繁殖风险偏高（预测细菌增殖 +").append(deltaLog).append(" log），请立即低温冷藏或限期下架。");
        }
        if (ingredientIds.isEmpty() || !ingredientMap.keySet().containsAll(ingredientIds)) {
            InspectionWorkflow.requireReview(mlResult, "INCOMPLETE_RECIPE");
            suggestion.append(" 配方不完整，需补齐后重新检测。");
        }
        if (Boolean.TRUE.equals(mlResult.getNeedsHumanReview()) && (mlResult.getPredictionSet() == null || mlResult.getPredictionSet().size() < 2)) {
            suggestion.append(" 该结果需要人工核验。");
        } else if (Boolean.TRUE.equals(mlResult.getNeedsHumanReview())) {
            suggestion.append(" [建议二次复核] 当前样本风控评估处于临界区间（候选可能范围：")
                    .append(mlResult.getPredictionSet()).append("），建议食安管理员结合现场情况二次确认。");
        }

        List<FoodHazardControlGuide> matchedGuides = matchGuidesInternal(dish, ingredients, containsRaw);

        log.info("单菜品成分交叉检测完成: dishId={}, dishName={}, hitRules={}, hitCcpGuides={}, predictedLevel={}",
                dishId, dish.getDishName(), matchedRules.size(), matchedGuides.size(), mlResult.getPredictedLevel());
        return DishSafetyReportVO.builder()
                .dishId(dishId)
                .recipeInput(new RecipeInput(
                        dish.getCategory(), extraContext, ingredientNames, containsRaw))
                .dishName(dish.getDishName())
                .stallName(stallName)
                .ingredientCount(ingredientCount)
                .additiveCount(additiveCount)
                .containsRaw(containsRaw)
                .crossRuleHitCount(matchedRules.size())
                .crossHazardDetails(crossDetails)
                .matchedHazardGuides(matchedGuides)
                .mlPrediction(mlResult)
                .overallSuggestion(suggestion.toString())
                .build();
    }

    @Override
    public List<FoodHazardControlGuide> matchHazardGuidesForDish(Long dishId) {
        if (dishId == null || hazardControlGuideMapper == null) {
            return Collections.emptyList();
        }
        FoodDish dish = dishMapper.selectById(dishId);
        if (dish == null) {
            return Collections.emptyList();
        }
        List<DishIngredientRelation> relations = relationService.getByDishId(dishId);
        List<Long> ingIds = relations.stream().map(DishIngredientRelation::getIngredientId).collect(Collectors.toList());
        List<FoodIngredient> ingredients = ingIds.isEmpty() ? Collections.emptyList() : ingredientMapper.selectByIds(ingIds);
        boolean containsRaw = relations.stream().anyMatch(r -> r.getIsRaw() != null && r.getIsRaw() == 1);
        return matchGuidesInternal(dish, ingredients, containsRaw);
    }

    private List<FoodHazardControlGuide> matchGuidesInternal(
            FoodDish dish,
            List<FoodIngredient> ingredients,
            boolean containsRaw) {
        if (hazardControlGuideMapper == null || dish == null) {
            return Collections.emptyList();
        }
        List<FoodHazardControlGuide> allGuides = hazardControlGuideMapper.selectList(null);
        if (allGuides == null || allGuides.isEmpty()) {
            return Collections.emptyList();
        }
        StringBuilder blob = new StringBuilder();
        if (dish.getDishName() != null) blob.append(dish.getDishName()).append(' ');
        if (dish.getCategory() != null) blob.append(dish.getCategory()).append(' ');
        if (dish.getCookingMethod() != null) blob.append(dish.getCookingMethod()).append(' ');
        for (FoodIngredient ing : ingredients) {
            if (ing.getName() != null) blob.append(ing.getName()).append(' ');
        }
        String text = blob.toString();

        List<FoodHazardControlGuide> matched = new ArrayList<>();
        for (FoodHazardControlGuide guide : allGuides) {
            // 单菜品后厨 CCP 卡片聚焦天然毒素/致病菌/生物胺红线，避免与专门的 8 大过敏原条重复
            if ("GB 7718 强制致敏原".equals(guide.getHazardCategory()) || guide.getTriggerKeywords() == null) {
                continue;
            }
            // 生鲜类引导仅当含生鲜或明确命中水产刺身词时触发，避免误报常规熟菜
            if ("FHC_005".equals(guide.getHazardCode()) && !containsRaw
                    && !text.contains("刺身") && !text.contains("生鱼") && !text.contains("海虾") && !text.contains("贝类")) {
                continue;
            }
            String[] kws = guide.getTriggerKeywords().split("[、,，;；\\s]+");
            boolean hit = false;
            for (String kw : kws) {
                String k = kw.trim();
                if (k.length() >= 2 && text.contains(k)) {
                    hit = true;
                    break;
                }
            }
            if (hit) {
                matched.add(guide);
            }
        }
        matched.sort(Comparator.comparingInt(g -> {
            if ("CRITICAL".equalsIgnoreCase(g.getSeverity())) return 0;
            if ("HIGH".equalsIgnoreCase(g.getSeverity())) return 1;
            return 2;
        }));
        return matched.stream().limit(4).collect(Collectors.toList());
    }

    @Override
    public List<CrossHazardDetailVO> detectMultiDishCrossHazards(MultiDishCrossCheckDTO dto) {
        log.info("开始跨菜品成分交叉检测: dishIds={}", dto != null ? dto.getDishIds() : null);
        if (dto == null || dto.getDishIds() == null || dto.getDishIds().isEmpty()) {
            log.warn("跨菜品成分交叉检测 skipped: dishIds为空");
            return Collections.emptyList();
        }

        // 汇聚所有选中菜品中的全部成分
        Set<Long> allIngredientIds = new HashSet<>();
        for (Long dishId : dto.getDishIds()) {
            List<DishIngredientRelation> relations = relationService.getByDishId(dishId);
            for (DishIngredientRelation r : relations) {
                allIngredientIds.add(r.getIngredientId());
            }
        }

        List<Long> idList = new ArrayList<>(allIngredientIds);
        List<CrossHazardRule> rules = findCrossRules(idList);
        List<FoodIngredient> ingredients = idList.isEmpty() ? Collections.emptyList() : ingredientMapper.selectByIds(idList);
        Map<Long, FoodIngredient> ingredientMap = ingredients.stream().collect(Collectors.toMap(FoodIngredient::getId, i -> i));

        List<CrossHazardDetailVO> result = new ArrayList<>();
        for (CrossHazardRule rule : rules) {
            FoodIngredient ingA = ingredientMap.get(rule.getIngredientAId());
            FoodIngredient ingB = ingredientMap.get(rule.getIngredientBId());
            result.add(CrossHazardDetailVO.builder()
                    .ruleName(rule.getRuleName())
                    .ingredientAName(ingA != null ? ingA.getName() : "成分#" + rule.getIngredientAId())
                    .ingredientBName(ingB != null ? ingB.getName() : "成分#" + rule.getIngredientBId())
                    .hazardLevel(rule.getHazardLevel())
                    .ruleCategory(rule.getRuleCategory())
                    .toxicologyMechanism(rule.getToxicologyMechanism())
                    .symptoms(rule.getSymptoms())
                    .preventiveMeasure(rule.getPreventiveMeasure())
                    .sourceStandard(rule.getSourceStandard())
                    .build());
        }
        log.info("跨菜品成分交叉检测完成: 共命中{}条规则", result.size());
        return result;
    }

    /**
     * 清洗菜品工艺与储存文本，移除温度裸数字（如 "保温>60℃" 中的 "60"、"2-6℃"），
     * 避免温控数值在 NLP 分词后污染配料注意力词元（温度已由数值特征 envTemp 精确传入）
     */
    private String sanitizeExtraContext(String cookingMethod, String storageTemp) {
        StringBuilder sb = new StringBuilder();
        if (cookingMethod != null && !cookingMethod.isBlank()) {
            sb.append(cookingMethod.trim());
        }
        if (storageTemp != null && !storageTemp.isBlank()) {
            String cleaned = storageTemp
                    .replaceAll("[<>≤≥~\\-]?\\d+(?:\\.\\d+)?(?:\\s*[\\-~]\\s*\\d+(?:\\.\\d+)?)?\\s*[℃°CcFf]?", "")
                    .replaceAll("\\s+", " ")
                    .trim();
            if (!cleaned.isEmpty()) {
                if (sb.length() > 0) {
                    sb.append(' ');
                }
                sb.append(cleaned);
            }
        }
        return sb.toString();
    }

    @Override
    public List<CrossHazardRule> findCrossRules(List<Long> ingredientIds) {
        if (ingredientIds == null || ingredientIds.size() < 2) {
            return Collections.emptyList();
        }

        List<CrossHazardRule> allRules = crossRuleMapper.selectList(null);
        Set<Long> set = new HashSet<>(ingredientIds);
        List<CrossHazardRule> hitRules = new ArrayList<>();

        for (CrossHazardRule r : allRules) {
            // 双向检测
            if (set.contains(r.getIngredientAId()) && set.contains(r.getIngredientBId())) {
                hitRules.add(r);
            }
        }
        log.debug("匹配成分交叉规则完成: ingredientCount={}, hitCount={}", ingredientIds.size(), hitRules.size());
        return hitRules;
    }

    @Override
    public MlFeatureVector extractFeatures(Long dishId, Double currentStorageHours, Double currentEnvTemp) {
        FoodDish dish = dishMapper.selectById(dishId);
        List<DishIngredientRelation> relations = relationService.getByDishId(dishId);
        List<Long> ingIds = relations.stream().map(DishIngredientRelation::getIngredientId).collect(Collectors.toList());
        List<FoodIngredient> ingredients = ingIds.isEmpty() ? Collections.emptyList() : ingredientMapper.selectByIds(ingIds);

        // 1. 命中规则
        List<CrossHazardRule> hits = findCrossRules(ingIds);
        int maxSev = 0;
        for (CrossHazardRule r : hits) {
            int s = 0;
            if ("LOW".equalsIgnoreCase(r.getHazardLevel())) s = 1;
            else if ("MEDIUM".equalsIgnoreCase(r.getHazardLevel())) s = 2;
            else if ("HIGH".equalsIgnoreCase(r.getHazardLevel())) s = 3;
            else if ("CRITICAL".equalsIgnoreCase(r.getHazardLevel())) s = 4;
            if (s > maxSev) maxSev = s;
        }

        // 2. 添加剂与生鲜
        long additives = ingredients.stream().filter(i -> "食品添加剂".equals(i.getCategory())).count();
        double additiveStack = additives * 0.85;
        boolean raw = relations.stream().anyMatch(r -> r.getIsRaw() != null && r.getIsRaw() == 1);

        // 3. 存储温控风险
        double hours = currentStorageHours != null ? currentStorageHours : 1.5;
        double temp = currentEnvTemp != null ? currentEnvTemp : 25.0;
        double tempRisk = 1.0;
        if (dish != null && dish.getShelfLifeHours() != null && hours > dish.getShelfLifeHours()) {
            tempRisk += (hours - dish.getShelfLifeHours()) * 2.0;
        }
        if (temp > 30.0 || (temp > 15.0 && raw)) {
            tempRisk += 2.5;
        }

        // 4. 档口历史表现 & 按真实成分/菜品计算嘌呤负荷、升糖负荷与 5 项营养
        CanteenStall stall = (dish != null && dish.getStallId() != null) ? stallService.getById(dish.getStallId()) : null;
        double hygiene = stall != null && stall.getHygieneScore() != null ? stall.getHygieneScore().doubleValue() : 95.0;

        long highPurineCnt = ingredients.stream()
                .filter(i -> "HIGH".equalsIgnoreCase(i.getPurineLevel())
                        || (i.getClinicalTags() != null && i.getClinicalTags().contains("高嘌呤")))
                .count();
        long medPurineCnt = ingredients.stream()
                .filter(i -> "MEDIUM".equalsIgnoreCase(i.getPurineLevel()))
                .count();
        double purineLoad = Math.min(100.0, 15.0 + highPurineCnt * 28.0 + medPurineCnt * 12.0);

        long highGiCnt = ingredients.stream()
                .filter(i -> "HIGH".equalsIgnoreCase(i.getGlycemicIndex())
                        || (i.getClinicalTags() != null && i.getClinicalTags().contains("高糖")))
                .count();
        long medGiCnt = ingredients.stream()
                .filter(i -> "MEDIUM".equalsIgnoreCase(i.getGlycemicIndex()))
                .count();
        double glycemicLoad = Math.min(100.0, 20.0 + highGiCnt * 25.0 + medGiCnt * 10.0);
        if (dish != null && dish.getSugarG() != null && dish.getSugarG().doubleValue() > 0) {
            glycemicLoad = Math.min(100.0, Math.max(glycemicLoad, dish.getSugarG().doubleValue() * 2.5));
        }

        MlFeatureVector.MlFeatureVectorBuilder builder = MlFeatureVector.builder()
                .ingredientCount((double) ingredients.size())
                .crossRuleHits((double) hits.size())
                .maxCrossSeverity((double) maxSev)
                .additiveCount((double) additives)
                .additiveStackIndex(additiveStack)
                .rawIngredientFlag(raw ? 1.0 : 0.0)
                .storageTempRisk(Math.min(10.0, tempRisk))
                .stallHygieneScore(hygiene)
                .stallViolationCount(hygiene < 80 ? 2.0 : (hygiene < 90 ? 1.0 : 0.0))
                .userAllergenMatch(0.0)
                .userChronicConflict(0.0)
                .purineLoad(purineLoad)
                .glycemicLoad(glycemicLoad);

        if (dish != null) {
            if (dish.getEnergyKcal() != null) builder.energyKcal100g(dish.getEnergyKcal().doubleValue());
            if (dish.getFatG() != null) builder.fat100g(dish.getFatG().doubleValue());
            if (dish.getSugarG() != null) builder.sugars100g(dish.getSugarG().doubleValue());
            if (dish.getProteinG() != null) builder.proteins100g(dish.getProteinG().doubleValue());
            if (dish.getSodiumMg() != null) builder.sodium100g(Math.round((dish.getSodiumMg().doubleValue() / 1000.0) * 1000.0) / 1000.0);
        }
        return builder.build();
    }

    @Override
    public OcrScanResultVO scanLabelText(String text) {
        return checkedLabel(mlInferenceEngine.scanFoodLabelText(text), null);
    }

    private OcrScanResultVO checkedLabel(OcrScanResultVO result, String imageUrl) {
        if (result == null) {
            throw new RuntimeException("配料分析服务暂未连接，请稍后重试");
        }
        if (!Boolean.TRUE.equals(result.getHasIngredientList()) || result.getDetectedIngredients() == null
                || result.getDetectedIngredients().isEmpty()) {
            throw new IllegalArgumentException("未确认配料表，请补拍配料标题和完整配料");
        }
        result.setImageUrl(imageUrl);
        enrichOcrWithAuthorityAndPersonalProfile(result);
        return result;
    }

    @Override
    public OcrScanResultVO scanLabelImage(MultipartFile file) {
        return scanImage(file, false);
    }

    @Override
    public OcrScanResultVO scanPackagePhoto(MultipartFile file) {
        return scanImage(file, true);
    }

    private OcrScanResultVO scanImage(MultipartFile file, boolean allowGuidance) {
        FileStorageService.StoredImage saved = publicSite
                ? fileStorageService.validateForAnalysis(file) : fileStorageService.validateAndStoreImage(file);
        try {
            OcrScanResultVO scan = mlInferenceEngine.scanFoodLabelImage(saved.bytes(), saved.filename());
            if (allowGuidance && scan != null && Boolean.FALSE.equals(scan.getHasIngredientList()) && scan.getPackageVision() != null) {
                fileStorageService.discard(saved);
                return scan;
            }
            return checkedLabel(scan, saved.url());
        } catch (RuntimeException failure) {
            try {
                fileStorageService.discard(saved);
            } catch (RuntimeException cleanup) {
                log.warn("识图失败后未能清理临时图片", cleanup);
                failure.addSuppressed(cleanup);
            }
            throw failure;
        }
    }

    /**
     * [P0-2] 将配料表 OCR 识别结果与三大权威库及当前登录用户个人健康档案深度联动：
     * 1. 反查 309 种 GB 2760 & EFSA 添加剂毒理限量标准详情（自动排除 ConText 豁免的“无/零添加”项）
     * 2. 匹配 26 条高危食材天然毒素/致病菌/GB 7718 隐性致敏防控指南
     * 3. 联动当前登录用户的过敏原、慢病代谢及 NMPA 常用药给出“我能不能吃”个性化避雷结论
     */
    public void enrichOcrWithAuthorityAndPersonalProfile(OcrScanResultVO ocrResult) {
        if (ocrResult == null) {
            return;
        }
        Set<String> negatedSet = new HashSet<>();
        if (ocrResult.getNegatedAdditives() != null) {
            ocrResult.getNegatedAdditives().stream().filter(Objects::nonNull).map(String::trim).forEach(negatedSet::add);
        }
        if (ocrResult.getNegatedAllergens() != null) {
            ocrResult.getNegatedAllergens().stream().filter(Objects::nonNull).map(String::trim).forEach(negatedSet::add);
        }

        List<String> presentTokens = new ArrayList<>();
        if (ocrResult.getDetectedIngredients() != null) {
            for (String t : ocrResult.getDetectedIngredients()) {
                if (t != null && !t.isBlank() && !negatedSet.contains(t.trim())) {
                    presentTokens.add(t.trim());
                }
            }
        }
        if (ocrResult.getHighConcernAdditives() != null) {
            for (String t : ocrResult.getHighConcernAdditives()) {
                if (t != null && !t.isBlank() && !negatedSet.contains(t.trim())) {
                    presentTokens.add(t.trim());
                }
            }
        }
        if (ocrResult.getPresentIllegalSubstances() != null) {
            for (String t : ocrResult.getPresentIllegalSubstances()) {
                if (t != null && !t.isBlank()) {
                    presentTokens.add(t.trim());
                }
            }
        }
        String presentBlob = String.join(" ", presentTokens);
        String presentBlobLower = presentBlob.toLowerCase(Locale.ROOT);

        // 1. 反查 GB 2760 & EFSA 添加剂毒理限量库
        List<FoodAdditiveStandard> matchedAdditives = new ArrayList<>();
        if (additiveStandardMapper != null && !presentTokens.isEmpty()) {
            List<FoodAdditiveStandard> allStandards = additiveStandardMapper.selectList(null);
            if (allStandards != null) {
                Set<Long> seenIds = new HashSet<>();
                for (FoodAdditiveStandard std : allStandards) {
                    if (std.getCnName() == null || std.getCnName().isBlank()) continue;
                    String cn = std.getCnName().trim();
                    if (negatedSet.stream().anyMatch(n -> n.contains(cn) || cn.contains(n))) {
                        continue;
                    }
                    boolean hit = false;
                    for (String tok : presentTokens) {
                        if (tok.equalsIgnoreCase(cn)
                                || (cn.length() >= 2 && tok.contains(cn))
                                || (tok.length() >= 2 && cn.contains(tok))
                                || (std.getENumber() != null && !std.getENumber().isBlank()
                                    && tok.toUpperCase(Locale.ROOT).contains(std.getENumber().toUpperCase(Locale.ROOT)))) {
                            hit = true;
                            break;
                        }
                    }
                    if (hit && seenIds.add(std.getId())) {
                        matchedAdditives.add(std);
                    }
                }
                matchedAdditives.sort(Comparator
                        .comparingInt((FoodAdditiveStandard s) -> "C".equalsIgnoreCase(s.getRiskLevel()) ? 0 : ("B".equalsIgnoreCase(s.getRiskLevel()) ? 1 : 2))
                        .thenComparingInt(s -> "high".equalsIgnoreCase(s.getEfsaOverexposure()) ? 0 : ("moderate".equalsIgnoreCase(s.getEfsaOverexposure()) ? 1 : 2)));
                if (matchedAdditives.size() > 12) {
                    matchedAdditives = matchedAdditives.subList(0, 12);
                }
            }
        }
        ocrResult.setMatchedAdditiveStandards(matchedAdditives);

        // 2. 匹配高危食材与致病菌/GB 7718 防控指南
        List<FoodHazardControlGuide> matchedGuides = new ArrayList<>();
        if (hazardControlGuideMapper != null) {
            List<FoodHazardControlGuide> allGuides = hazardControlGuideMapper.selectList(null);
            StringBuilder guideBlob = new StringBuilder(presentBlob);
            if (ocrResult.getMatchedAllergenHints() != null) {
                for (String a : ocrResult.getMatchedAllergenHints()) {
                    if (a != null && !negatedSet.contains(a.trim())) {
                        guideBlob.append(' ').append(a.trim());
                    }
                }
            }
            String gText = guideBlob.toString();
            if (allGuides != null && !gText.isBlank()) {
                for (FoodHazardControlGuide g : allGuides) {
                    if (g.getTriggerKeywords() == null) continue;
                    String[] kws = g.getTriggerKeywords().split("[、,，;；\\s]+");
                    boolean hit = false;
                    for (String kw : kws) {
                        String k = kw.trim();
                        if (k.length() >= 2 && gText.contains(k) && negatedSet.stream().noneMatch(n -> n.contains(k))) {
                            hit = true;
                            break;
                        }
                    }
                    if (hit) {
                        matchedGuides.add(g);
                    }
                }
                matchedGuides.sort(Comparator.comparingInt(g ->
                        "CRITICAL".equalsIgnoreCase(g.getSeverity()) ? 0 : ("HIGH".equalsIgnoreCase(g.getSeverity()) ? 1 : 2)));
                if (matchedGuides.size() > 6) {
                    matchedGuides = matchedGuides.subList(0, 6);
                }
            }
        }
        ocrResult.setMatchedHazardGuides(matchedGuides);

        // 3. 联动当前登录用户的个人健康档案
        Long currentUserId = UserContext.getCurrentUserId();
        if (currentUserId == null || userHealthProfileService == null) {
            return;
        }
        UserHealthProfile profile = userHealthProfileService.getByUserId(currentUserId);
        if (profile == null) {
            ocrResult.setPersonalHealthCheck(Map.of("hasProfile", false, "verdict", "NO_PROFILE",
                    "summary", "还没有本人档案。可先查看下方的包装信息，建档后再核对个人风险。"));
            return;
        }
        if (java.util.stream.Stream.of(profile.getAllergens(), profile.getChronicConditions(),
                profile.getMetabolicTraits(), profile.getCurrentMedications()).filter(Objects::nonNull)
                .flatMap(v -> Arrays.stream(v.split("[,，、;；\\s]+")))
                .noneMatch(v -> !v.isBlank() && !EMPTY_PROFILE_ITEMS.contains(v.toLowerCase(Locale.ROOT)))) {
            ocrResult.setPersonalHealthCheck(Map.of("hasProfile", true, "verdict", "NO_RISK_ITEMS",
                    "summary", "本人档案已保存，暂无过敏原、慢病、代谢特质或用药可供核对。饮食偏好不参与本次判断。"));
            return;
        }

        // 原文还包含否定声明、营养表和共线警示，不能作为明确配料再次搜索。
        String traceText = String.join(" ", Objects.requireNonNullElse(ocrResult.getMayContainClaims(), List.<String>of()))
                .toLowerCase(Locale.ROOT);

        List<String> userAllergenHits = new ArrayList<>();
        List<String> userMayContainHits = new ArrayList<>();
        if (profile.getAllergens() != null && !profile.getAllergens().isBlank()) {
            String[] userAllergens = profile.getAllergens().split("[,，、;；\\s]+");
            List<String> hints = ocrResult.getMatchedAllergenHints() != null ? ocrResult.getMatchedAllergenHints() : Collections.emptyList();
            List<String> mayContains = ocrResult.getMayContainAllergens() != null ? ocrResult.getMayContainAllergens() : Collections.emptyList();
            for (String rawA : userAllergens) {
                String ua = rawA.trim()
                        .replaceAll("^(对|忌吃|忌食|忌|不吃|不能吃|严禁|禁止)+", "")
                        .replaceAll("(过敏源|致敏原|过敏|不耐受|禁忌)+$", "")
                        .trim();
                if (ua.isEmpty() || EMPTY_PROFILE_ITEMS.contains(ua.toLowerCase(Locale.ROOT))) {
                    continue;
                }
                List<String> expandedAllergens = expandOcrAllergenKeywords(ua);
                boolean excluded = negatedSet.stream().anyMatch(n ->
                        expandedAllergens.stream().anyMatch(k -> n.contains(k) || k.contains(n)));
                boolean possible = mayContains.stream().anyMatch(m -> m != null
                        && expandedAllergens.stream().anyMatch(k -> m.toLowerCase(Locale.ROOT).contains(k)))
                        || expandedAllergens.stream().anyMatch(traceText::contains);
                // 兼容旧版 OCR 把同一微量成分同时放入配方与提示列表的响应。
                boolean hitPresent = hints.stream().anyMatch(h -> h != null && !h.isBlank()
                        && !h.contains("微量/共线")
                        && expandedAllergens.stream().anyMatch(k -> h.toLowerCase(Locale.ROOT).contains(k)))
                        || (!excluded && !possible
                        && expandedAllergens.stream().anyMatch(presentBlobLower::contains));
                if (hitPresent) {
                    userAllergenHits.add("包装列出的成分与您的过敏原【" + ua + "】匹配");
                } else if (possible) {
                    userMayContainHits.add("包装提示可能含有【" + ua + "】或共用产线，请核对原标签");
                }
            }
        }

        List<String> userChronicHits = new ArrayList<>();
        String chronic = (profile.getChronicConditions() != null ? profile.getChronicConditions() : "")
                + " " + (profile.getMetabolicTraits() != null ? profile.getMetabolicTraits() : "");
        Map<String, Object> nut = ocrResult.getExtractedNutrition();
        double sodium100g = nut != null && nut.get("sodium100g") instanceof Number n ? n.doubleValue() : 0.0;
        double sugars100g = nut != null && nut.get("sugars100g") instanceof Number n ? n.doubleValue() : 0.0;

        if (chronic.contains("血压") || chronic.contains("肾") || chronic.contains("心衰") || chronic.contains("限钠")) {
            if (sodium100g >= 0.6) {
                userChronicHits.add("识别的钠含量偏高，请核对营养表中的钠含量和实际食用份量");
            } else if (presentBlob.contains("食用盐") || presentBlob.contains("食盐") || presentBlob.contains("亚硝酸钠") || presentBlob.contains("酱油")) {
                userChronicHits.add("配料中有含钠成分，请核对营养表中的钠含量和食用份量");
            } else if (nut == null || !(nut.get("sodium100g") instanceof Number)) {
                userChronicHits.add("缺少钠含量，无法核对限钠需求，请查看营养成分表");
            }
        }
        if (chronic.contains("糖尿病") || chronic.contains("控糖") || chronic.contains("血糖") || chronic.contains("限糖")) {
            if (sugars100g >= 10.0 || presentBlob.contains("白砂糖") || presentBlob.contains("果糖") || presentBlob.contains("糖浆")) {
                userChronicHits.add("识别到糖含量偏高或含糖配料，请核对营养表和实际食用份量");
            } else if (nut == null || !(nut.get("sugars100g") instanceof Number)) {
                userChronicHits.add("缺少糖含量，无法核对控糖需求，不能把碳水化合物含量直接当成糖含量");
            }
        }
        if ((chronic.contains("痛风") || chronic.contains("尿酸"))
                && (presentBlob.contains("果糖") || presentBlob.contains("海鲜") || presentBlob.contains("虾")
                    || presentBlob.contains("贝") || presentBlob.contains("核苷酸") || presentBlob.contains("啤酒"))) {
            userChronicHits.add("本品含高嘌呤或高果糖负荷成分，高尿酸/痛风人群建议回避");
        }
        if (chronic.contains("乳糖") && (presentBlob.contains("牛奶") || presentBlob.contains("牛乳") || presentBlob.contains("乳粉") || presentBlob.contains("乳清") || presentBlob.contains("奶油"))) {
            userChronicHits.add("发现乳制品成分，请另行核对乳糖含量，乳糖不耐受与牛奶过敏需要分别判断");
        }
        if ((chronic.contains("苯丙酮") || chronic.toUpperCase(Locale.ROOT).contains("PKU")) && presentBlob.contains("阿斯巴甜")) {
            userChronicHits.add("【极高危】本品含阿斯巴甜，苯丙酮尿症(PKU)患者严禁食用");
        }
        if ((chronic.contains("蚕豆") || chronic.toUpperCase(Locale.ROOT).contains("G6PD")) && presentBlob.contains("蚕豆")) {
            userChronicHits.add("【极高危】本品含蚕豆成分，蚕豆病(G6PD缺乏症)患者严禁食用");
        }
        if ((chronic.contains("麸质") || chronic.contains("乳糜泻") || chronic.contains("麦胶"))
                && (presentBlob.contains("小麦") || presentBlob.contains("麸质") || presentBlob.contains("面粉")
                || presentBlob.contains("大麦") || presentBlob.contains("黑麦") || presentBlob.contains("wheat")
                || presentBlob.contains("gluten"))) {
            userChronicHits.add("【极高危】本品含小麦/麸质成分，乳糜泻及麸质不耐受人群严禁食用");
        }

        List<DrugConflictMatchVO> userDrugHits = new ArrayList<>();
        if (drugFoodConflictMapper != null && profile.getCurrentMedications() != null && !profile.getCurrentMedications().isBlank()) {
            List<String> userDrugs = Arrays.stream(profile.getCurrentMedications().split("[,，、;；\\s]+"))
                    .map(String::trim).filter(s -> !s.isEmpty() && !"无".equals(s)).collect(Collectors.toList());
            if (!userDrugs.isEmpty()) {
                List<DrugFoodConflict> allConflicts = drugFoodConflictMapper.selectList(null);
                if (allConflicts != null) {
                    Set<String> seenCodes = new HashSet<>();
                    for (DrugFoodConflict c : allConflicts) {
                        if (c.getDrugName() == null || c.getFoodKeywords() == null || seenCodes.contains(c.getConflictCode())) continue;
                        boolean drugMatch = userDrugs.stream().anyMatch(ud -> c.getDrugName().contains(ud) || ud.contains(c.getDrugName()));
                        if (!drugMatch) continue;
                        for (String fk : c.getFoodKeywords().split("[、,，;；\\s]+")) {
                            String k = fk.trim();
                            if (k.length() >= 2 && presentBlobLower.contains(k.toLowerCase(Locale.ROOT))
                                    && negatedSet.stream().noneMatch(n -> n.contains(k))) {
                                seenCodes.add(c.getConflictCode());
                                userDrugHits.add(DrugConflictMatchVO.builder()
                                        .conflictCode(c.getConflictCode())
                                        .drugName(c.getDrugName())
                                        .drugCategory(c.getDrugCategory())
                                        .matchedFoodLabel(k)
                                        .mechanism(c.getMechanism())
                                        .severity(c.getSeverity())
                                        .description(c.getDescription())
                                        .recommendation(c.getRecommendation())
                                        .sourceReference(c.getSourceReference())
                                        .build());
                                break;
                            }
                        }
                    }
                }
            }
        }

        boolean hasHighDrug = userDrugHits.stream().anyMatch(d -> "HIGH".equalsIgnoreCase(d.getSeverity()));
        String verdict;
        String summary;
        if (!userAllergenHits.isEmpty() || hasHighDrug || userChronicHits.stream().anyMatch(s -> s.contains("极高危"))) {
            verdict = "AVOID";
            summary = "已识别的配料与个人档案中的风险项匹配，请核对原标签及档案。";
        } else if (!userChronicHits.isEmpty() || !userDrugHits.isEmpty() || !userMayContainHits.isEmpty()) {
            verdict = "CAUTION";
            summary = "发现需要核对的个人风险提示，请查看下方证据并比对包装原文。";
        } else if (!presentBlob.isBlank() && presentBlob.codePoints()
                .noneMatch(c -> Character.UnicodeScript.of(c) == Character.UnicodeScript.HAN)) {
            verdict = "CAUTION";
            summary = "未识别到中文配料，外文词汇覆盖有限。请对照实物中文标签或向厂商核实过敏原。";
        } else if (Boolean.FALSE.equals(ocrResult.getHasIngredientList()) || presentTokens.isEmpty()
                || (ocrResult.getHasIngredientList() == null && ocrResult.getExtractedText() != null
                    && ocrResult.getExtractedText().matches("(?s).*(食品名称|产品名称|净含量|营养成分表|保质期).*"))
                || (ocrResult.getMlPrediction() != null
                && (Boolean.TRUE.equals(ocrResult.getMlPrediction().getNeedsHumanReview())
                    || "HIGH_HAZARD".equals(ocrResult.getMlPrediction().getPredictedLevel())))) {
            verdict = "CAUTION";
            summary = "配料信息不足或检测结果需要复核，暂时无法确认个人适用性。";
        } else {
            verdict = "SAFE";
            summary = "结合您已登记的个人健康档案核查，暂未发现与您个人过敏原、慢病或用药的直接冲突。";
        }

        Map<String, Object> personalCheck = new LinkedHashMap<>();
        personalCheck.put("hasProfile", true);
        personalCheck.put("verdict", verdict);
        personalCheck.put("summary", summary);
        personalCheck.put("matchedUserAllergens", userAllergenHits);
        personalCheck.put("matchedMayContainAllergens", userMayContainHits);
        personalCheck.put("matchedUserChronicRisks", userChronicHits);
        personalCheck.put("matchedUserDrugConflicts", userDrugHits);
        if (!userDrugHits.isEmpty()) {
            personalCheck.put("medicalDisclaimer",
                    "药食相互作用依据 NMPA 药品说明书整理，仅供膳食避雷参考，切勿自行停药，具体请遵医嘱。");
        }
        ocrResult.setPersonalHealthCheck(personalCheck);
    }

    private List<String> expandOcrAllergenKeywords(String allergen) {
        String low = allergen.toLowerCase(Locale.ROOT);
        if (low.contains("海鲜") || low.contains("水产")) {
            return List.of("海鲜", "水产", "海虾", "虾", "蟹", "鱼", "贝", "牡蛎", "生蚝", "鱿鱼", "三文鱼");
        }
        if (low.contains("奶") || low.contains("乳") || low.contains("酪蛋白") || low.equals("milk")) {
            return List.of("牛奶", "牛乳", "乳制品", "乳粉", "乳蛋白", "乳固体", "酪蛋白", "奶粉", "稀奶油", "黄油", "奶酪", "芝士", "乳清", "炼乳", "酸奶");
        }
        if (low.contains("小麦") || low.contains("麸质")) {
            return List.of("小麦", "麸质", "面粉", "麦芽", "大麦", "燕麦");
        }
        if (low.contains("坚果") || low.contains("杏仁")) {
            return List.of("坚果", "核桃", "巴旦木", "杏仁", "扁桃仁", "腰果", "开心果", "松子", "榛子");
        }
        if (low.contains("大豆") || low.contains("黄豆")) {
            return List.of("大豆", "黄豆", "豆腐", "豆浆", "豆干", "腐竹", "大豆卵磷脂", "酱油");
        }
        if (low.equals("蛋") || low.contains("鸡蛋") || low.contains("鸭蛋") || low.contains("蛋类")
                || low.contains("蛋清") || low.contains("蛋黄") || low.equals("egg")) {
            return List.of("蛋类", "鸡蛋", "鸭蛋", "蛋黄", "蛋清", "全蛋粉", "蛋液");
        }
        if (low.contains("花生")) {
            return List.of("花生", "花生碎", "花生酱", "花生油");
        }
        if (low.contains("芝麻")) {
            return List.of("芝麻", "麻酱", "麻油");
        }
        if (low.contains("芒果")) return List.of("芒果", "杨枝甘露");
        if (low.contains("猕猴桃") || low.contains("奇异果")) return List.of("猕猴桃", "奇异果");
        if (low.contains("西红柿") || low.contains("番茄")) return List.of("西红柿", "番茄");
        if (low.contains("菠萝") || low.contains("凤梨")) return List.of("菠萝", "凤梨");
        if (low.contains("土豆") || low.contains("马铃薯")) return List.of("土豆", "马铃薯");
        if (low.contains("香菜") || low.contains("芫荽")) return List.of("香菜", "芫荽");
        if (low.contains("酒精") || low.equals("酒")) return List.of("酒精", "料酒", "啤酒", "白酒", "黄酒", "红酒", "食用酒精");
        if (low.contains("味精") || low.contains("谷氨酸钠")) return List.of("味精", "谷氨酸钠", "鸡精", "e621");
        if (low.contains("亚硫酸")) return List.of("亚硫酸", "二氧化硫", "焦亚硫酸钠", "e220", "e223");
        return List.of(low);
    }
}
