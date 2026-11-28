package com.campus.foodsurveillance.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.campus.foodsurveillance.dto.DishCheckDTO;
import com.campus.foodsurveillance.dto.MultiDishCrossCheckDTO;
import com.campus.foodsurveillance.exception.ResourceNotFoundException;
import com.campus.foodsurveillance.mapper.CrossHazardRuleMapper;
import com.campus.foodsurveillance.mapper.FoodDishMapper;
import com.campus.foodsurveillance.mapper.FoodIngredientMapper;
import com.campus.foodsurveillance.ml.MlFeatureVector;
import com.campus.foodsurveillance.ml.MlInferenceEngine;
import com.campus.foodsurveillance.model.*;
import com.campus.foodsurveillance.service.CanteenStallService;
import com.campus.foodsurveillance.service.CrossHazardDetectionService;
import com.campus.foodsurveillance.service.DishIngredientRelationService;
import com.campus.foodsurveillance.service.FileStorageService;
import com.campus.foodsurveillance.vo.CrossHazardDetailVO;
import com.campus.foodsurveillance.vo.DishSafetyReportVO;
import com.campus.foodsurveillance.vo.MlPredictionResultVO;
import com.campus.foodsurveillance.vo.OcrScanResultVO;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

import java.util.*;
import java.util.stream.Collectors;

@Slf4j
@Service
@RequiredArgsConstructor
public class CrossHazardDetectionServiceImpl implements CrossHazardDetectionService {

    private final FoodDishMapper dishMapper;
    private final FoodIngredientMapper ingredientMapper;
    private final CrossHazardRuleMapper crossRuleMapper;
    private final DishIngredientRelationService relationService;
    private final CanteenStallService stallService;
    private final MlInferenceEngine mlInferenceEngine;
    private final FileStorageService fileStorageService;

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
        List<FoodIngredient> ingredients = ingredientIds.isEmpty() ? Collections.emptyList() : ingredientMapper.selectBatchIds(ingredientIds);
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
                    .toxicologyMechanism(rule.getToxicologyMechanism())
                    .symptoms(rule.getSymptoms())
                    .preventiveMeasure(rule.getPreventiveMeasure())
                    .build());
        }

        // 4. 特征抽取并调用 PyTorch 多模态深度学习推理 (离线时自动降级本地集成)
        MlFeatureVector featureVector = extractFeatures(dishId, dto.getCurrentStorageHours(), dto.getCurrentEnvTemp());
        List<String> ingredientNames = ingredients.stream().map(FoodIngredient::getName).collect(Collectors.toList());
        String extraContext = (dish.getCookingMethod() != null ? dish.getCookingMethod() : "")
                + " " + (dish.getStorageTemp() != null ? dish.getStorageTemp() : "");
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
            suggestion.append("【检测通过】各项成分交叉指标优良，安全指数高。");
        }

        if (mlResult.getMicrobialKinetics() != null && Boolean.TRUE.equals(mlResult.getMicrobialKinetics().get("dangerZoneFlag"))) {
            Object pathogen = mlResult.getMicrobialKinetics().getOrDefault("targetPathogenZh", "食源性微生物");
            Object deltaLog = mlResult.getMicrobialKinetics().getOrDefault("deltaLogCfu", 0.0);
            suggestion.append(" [常温存放提醒] 当前温湿度下").append(pathogen)
                    .append("繁殖风险偏高（预测细菌增殖 +").append(deltaLog).append(" log），请立即低温冷藏或限期下架。");
        }
        if (Boolean.TRUE.equals(mlResult.getNeedsHumanReview()) && mlResult.getPredictionSet() != null && !mlResult.getPredictionSet().isEmpty()) {
            suggestion.append(" [建议二次复核] 当前样本风控评估处于临界区间（候选可能范围：")
                    .append(mlResult.getPredictionSet()).append("），建议食安管理员结合现场情况二次确认。");
        }

        log.info("单菜品成分交叉检测完成: dishId={}, dishName={}, hitRules={}, predictedLevel={}",
                dishId, dish.getDishName(), matchedRules.size(), mlResult.getPredictedLevel());
        return DishSafetyReportVO.builder()
                .dishId(dishId)
                .dishName(dish.getDishName())
                .stallName(stallName)
                .ingredientCount(ingredientCount)
                .additiveCount(additiveCount)
                .containsRaw(containsRaw)
                .crossRuleHitCount(matchedRules.size())
                .crossHazardDetails(crossDetails)
                .mlPrediction(mlResult)
                .overallSuggestion(suggestion.toString())
                .build();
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
        List<FoodIngredient> ingredients = idList.isEmpty() ? Collections.emptyList() : ingredientMapper.selectBatchIds(idList);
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
                    .toxicologyMechanism(rule.getToxicologyMechanism())
                    .symptoms(rule.getSymptoms())
                    .preventiveMeasure(rule.getPreventiveMeasure())
                    .build());
        }
        log.info("跨菜品成分交叉检测完成: 共命中{}条规则", result.size());
        return result;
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
        List<FoodIngredient> ingredients = ingIds.isEmpty() ? Collections.emptyList() : ingredientMapper.selectBatchIds(ingIds);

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

        // 4. 档口历史表现
        CanteenStall stall = (dish != null && dish.getStallId() != null) ? stallService.getById(dish.getStallId()) : null;
        double hygiene = stall != null && stall.getHygieneScore() != null ? stall.getHygieneScore().doubleValue() : 95.0;

        return MlFeatureVector.builder()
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
                .purineLoad(25.0)
                .glycemicLoad(35.0)
                .build();
    }

    @Override
    public OcrScanResultVO scanLabelImage(MultipartFile file) {
        FileStorageService.StoredImage saved = fileStorageService.validateAndStoreImage(file);
        OcrScanResultVO ocrResult = mlInferenceEngine.scanFoodLabelImage(saved.bytes(), saved.filename());
        if (ocrResult == null) {
            throw new RuntimeException("PyTorch + RapidOCR 微服务暂不可用，请确认 8000 端口服务已启动");
        }
        ocrResult.setImageUrl(saved.url());
        return ocrResult;
    }
}
