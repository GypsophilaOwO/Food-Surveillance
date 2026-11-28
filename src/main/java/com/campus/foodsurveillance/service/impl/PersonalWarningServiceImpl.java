package com.campus.foodsurveillance.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.campus.foodsurveillance.dto.MultiDishCrossCheckDTO;
import com.campus.foodsurveillance.dto.PersonalCheckDTO;
import com.campus.foodsurveillance.exception.ResourceNotFoundException;
import com.campus.foodsurveillance.mapper.FoodDishMapper;
import com.campus.foodsurveillance.mapper.FoodIngredientMapper;
import com.campus.foodsurveillance.mapper.PersonalWarningLogMapper;
import com.campus.foodsurveillance.mapper.UserMapper;
import com.campus.foodsurveillance.ml.MlFeatureVector;
import com.campus.foodsurveillance.ml.MlInferenceEngine;
import com.campus.foodsurveillance.model.*;
import com.campus.foodsurveillance.service.CrossHazardDetectionService;
import com.campus.foodsurveillance.service.DishIngredientRelationService;
import com.campus.foodsurveillance.service.PersonalWarningService;
import com.campus.foodsurveillance.service.UserHealthProfileService;
import com.campus.foodsurveillance.vo.CrossHazardDetailVO;
import com.campus.foodsurveillance.vo.MlPredictionResultVO;
import com.campus.foodsurveillance.vo.PersonalWarningResultVO;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.time.LocalDateTime;
import java.util.*;
import java.util.stream.Collectors;

@Slf4j
@Service
@RequiredArgsConstructor
public class PersonalWarningServiceImpl extends ServiceImpl<PersonalWarningLogMapper, PersonalWarningLog> implements PersonalWarningService {

    private final UserMapper userMapper;
    private final UserHealthProfileService healthProfileService;
    private final FoodDishMapper dishMapper;
    private final FoodIngredientMapper ingredientMapper;
    private final DishIngredientRelationService relationService;
    private final CrossHazardDetectionService crossHazardDetectionService;
    private final MlInferenceEngine mlInferenceEngine;
    private final ObjectMapper objectMapper = new ObjectMapper();

    @Override
    public PersonalWarningResultVO evaluatePersonalWarning(PersonalCheckDTO dto) {
        Long userId = dto.getUserId();
        log.info("开始个性化饮食预警评估: userId={}, dishIds={}", userId, dto.getDishIds());
        User user = userMapper.selectById(userId);
        if (user == null) {
            log.warn("个性化预警评估失败, 用户不存在: userId={}", userId);
            throw new ResourceNotFoundException("用户不存在: " + userId);
        }

        UserHealthProfile profile = healthProfileService.getByUserId(userId);
        List<FoodDish> dishes = dto.getDishIds().isEmpty() ? Collections.emptyList() : dishMapper.selectBatchIds(dto.getDishIds());

        // 收集这一餐中的全部成分与生鲜状态
        Set<Long> ingredientIds = new HashSet<>();
        boolean containsRawIngredient = false;
        for (Long dishId : dto.getDishIds()) {
            List<DishIngredientRelation> rels = relationService.getByDishId(dishId);
            for (DishIngredientRelation r : rels) {
                ingredientIds.add(r.getIngredientId());
                if (r.getIsRaw() != null && r.getIsRaw() == 1) {
                    containsRawIngredient = true;
                }
            }
        }
        List<FoodIngredient> ingredients = ingredientIds.isEmpty() ? Collections.emptyList() : ingredientMapper.selectBatchIds(new ArrayList<>(ingredientIds));

        // 1. 过敏原碰撞检测 (支持食材名称、成分大类及常见致敏原同义词簇联合判定)
        Set<String> matchedAllergenSet = new LinkedHashSet<>();
        if (profile != null && profile.getAllergens() != null && !profile.getAllergens().isBlank()) {
            List<String> userAllergenList = Arrays.stream(profile.getAllergens().split("[,，、;；\\s]+"))
                    .map(String::trim).filter(s -> !s.isEmpty()).collect(Collectors.toList());

            for (String allergen : userAllergenList) {
                List<String> keywords = resolveAllergenKeywords(allergen);
                for (FoodIngredient ing : ingredients) {
                    if (matchesAnyKeyword(ing.getName(), keywords)
                            || matchesAnyKeyword(ing.getCategory(), keywords)) {
                        matchedAllergenSet.add("成分【" + ing.getName() + "】(" + ing.getCategory() + ")与您的过敏原【" + allergen + "】高度冲突！");
                    }
                }
                for (FoodDish dish : dishes) {
                    if (matchesAnyKeyword(dish.getDishName(), keywords)) {
                        matchedAllergenSet.add("菜品【" + dish.getDishName() + "】名称特征命中您的过敏原【" + allergen + "】！");
                    }
                }
            }
        }
        List<String> matchedAllergens = new ArrayList<>(matchedAllergenSet);

        // 2. 慢性代谢与健康冲突检测
        List<String> matchedChronicRisks = new ArrayList<>();
        int chronicConflictLevel = 0;
        double totalPurine = 20.0;
        double totalGlycemic = 30.0;

        if (profile != null) {
            String chronic = profile.getChronicConditions() != null ? profile.getChronicConditions() : "";
            String traits = profile.getMetabolicTraits() != null ? profile.getMetabolicTraits() : "";

            // 高尿酸/痛风人群检测
            if (chronic.contains("尿酸") || chronic.contains("痛风")) {
                long highPurineCount = ingredients.stream().filter(i -> "HIGH".equalsIgnoreCase(i.getPurineLevel())).count();
                if (highPurineCount > 0) {
                    matchedChronicRisks.add("检测到 " + highPurineCount + " 种高嘌呤食材 (如浓汤/海鲜/动物内脏)，严重增加痛风发作风险！");
                    chronicConflictLevel = Math.max(chronicConflictLevel, 2);
                    totalPurine += highPurineCount * 30.0;
                }
            }

            // 糖尿病人群检测
            if (chronic.contains("糖")) {
                long highGiCount = ingredients.stream().filter(i -> "HIGH".equalsIgnoreCase(i.getGlycemicIndex())).count();
                if (highGiCount > 0) {
                    matchedChronicRisks.add("检测到高升糖指数(GI)食材或糖浆，餐后血糖波动隐患大！");
                    chronicConflictLevel = Math.max(chronicConflictLevel, 2);
                    totalGlycemic += highGiCount * 25.0;
                }
            }

            // 乳糖不耐受检测
            if (traits.contains("乳糖")) {
                boolean containsMilk = ingredients.stream().anyMatch(i -> i.getName().contains("牛奶") || "乳制品".equals(i.getCategory()));
                if (containsMilk) {
                    matchedChronicRisks.add("检测到乳制品成分，可能引起乳糖不耐受性腹胀、肠绞痛及腹泻！");
                    chronicConflictLevel = Math.max(chronicConflictLevel, 1);
                }
            }

            // 蚕豆病(G6PD缺乏症)检测
            if (traits.contains("蚕豆")) {
                boolean containsFava = ingredients.stream().anyMatch(i -> i.getName().contains("蚕豆"));
                if (containsFava) {
                    matchedChronicRisks.add("【极高危】检测到蚕豆成分！G6PD缺乏症食用可诱发急性溶血性贫血！");
                    chronicConflictLevel = 3;
                }
            }
        }

        // 3. 跨菜品成分交叉相克检测
        MultiDishCrossCheckDTO multiDto = new MultiDishCrossCheckDTO();
        multiDto.setDishIds(dto.getDishIds());
        List<CrossHazardDetailVO> crossHazards = crossHazardDetectionService.detectMultiDishCrossHazards(multiDto);

        // 4. 提取机器学习特征，运行机器学习智能预警推断
        int maxSeverity = 0;
        for (CrossHazardDetailVO ch : crossHazards) {
            int s = 0;
            if ("LOW".equalsIgnoreCase(ch.getHazardLevel())) s = 1;
            else if ("MEDIUM".equalsIgnoreCase(ch.getHazardLevel())) s = 2;
            else if ("HIGH".equalsIgnoreCase(ch.getHazardLevel())) s = 3;
            else if ("CRITICAL".equalsIgnoreCase(ch.getHazardLevel())) s = 4;
            if (s > maxSeverity) maxSeverity = s;
        }

        MlFeatureVector featureVector = MlFeatureVector.builder()
                .ingredientCount((double) ingredients.size())
                .crossRuleHits((double) crossHazards.size())
                .maxCrossSeverity((double) maxSeverity)
                .additiveCount((double) ingredients.stream().filter(i -> "食品添加剂".equals(i.getCategory())).count())
                .additiveStackIndex(ingredients.stream().filter(i -> "食品添加剂".equals(i.getCategory())).count() * 0.9)
                .rawIngredientFlag(containsRawIngredient ? 1.0 : 0.0)
                .storageTempRisk(2.0)
                .stallHygieneScore(95.0)
                .stallViolationCount(0.0)
                .userAllergenMatch((double) matchedAllergens.size())
                .userChronicConflict((double) chronicConflictLevel)
                .purineLoad(Math.min(100.0, totalPurine))
                .glycemicLoad(Math.min(100.0, totalGlycemic))
                .build();

        String mealDishNames = dishes.stream().map(FoodDish::getDishName).collect(Collectors.joining(" + "));
        List<String> mealIngredientNames = ingredients.stream().map(FoodIngredient::getName).collect(Collectors.toList());
        Set<String> domainSet = dishes.stream()
                .map(FoodDish::getDataDomain)
                .filter(Objects::nonNull)
                .map(String::trim)
                .filter(s -> !s.isEmpty())
                .collect(Collectors.toSet());
        String inferredDomain = domainSet.size() == 1 ? domainSet.iterator().next() : null;
        MlPredictionResultVO mlResult = mlInferenceEngine.predictDish(
                mealDishNames,
                "套餐组合",
                mealIngredientNames,
                featureVector,
                containsRawIngredient,
                1.5,
                25.0,
                "",
                inferredDomain
        );

        // 5. 判定最终综合预警等级
        String warningLevel;
        String warningBadge;
        List<String> adviceList = new ArrayList<>();

        if (!matchedAllergens.isEmpty() || chronicConflictLevel >= 3 || maxSeverity >= 4) {
            warningLevel = "RED_DANGER";
            warningBadge = "【红色高危警报】绝对禁食！";
            adviceList.add("请立即停止食用该套餐，存在急性严重不良反应/过敏休克危险！");
            adviceList.add("如已少量误食并出现呼吸困难或皮肤大面积红斑，请即刻联系校医院应急电话！");
        } else if (!matchedChronicRisks.isEmpty() || maxSeverity >= 3 || "HIGH_HAZARD".equals(mlResult.getPredictedLevel())) {
            warningLevel = "ORANGE_WARN";
            warningBadge = "【橙色中度预警】建议替换菜品";
            adviceList.add("当前搭配不利于您的健康代谢或存在成分交叉隐患，建议更换为清淡低敏菜品。");
        } else if (!crossHazards.isEmpty() || "MEDIUM_RISK".equals(mlResult.getPredictedLevel())) {
            warningLevel = "YELLOW_CARE";
            warningBadge = "【黄色轻度注意】注意摄入量";
            adviceList.add("存在轻微成分配伍拮抗（例如高钙与草酸吸收率降低），建议增加饮水量或间隔食用。");
        } else {
            warningLevel = "GREEN_SAFE";
            warningBadge = "【绿色安全适宜】营养均衡";
            adviceList.add("未检出成分交叉隐患与个人敏感原，菜品安全指数良好，可放心享用。");
        }

        if (mlResult.getPredictedAllergens() != null && !mlResult.getPredictedAllergens().isEmpty()) {
            List<String> highProbAllergens = mlResult.getPredictedAllergens().entrySet().stream()
                    .filter(entry -> entry.getValue() != null && entry.getValue() >= 0.70)
                    .map(entry -> entry.getKey() + "(" + Math.round(entry.getValue() * 100) + "%)")
                    .collect(Collectors.toList());
            if (!highProbAllergens.isEmpty()) {
                adviceList.add("【PyTorch 深度学习识别】基于配料语义检出潜在常见致敏成分：" + String.join("、", highProbAllergens));
            }
        }

        // 6. 持久化记录到数据库日志表
        try {
            String dishNamesStr = dishes.stream().map(FoodDish::getDishName).collect(Collectors.joining(" + "));
            String dishIdsStr = dto.getDishIds().stream().map(String::valueOf).collect(Collectors.joining(","));
            String allergensJson = matchedAllergens.isEmpty() ? "无" : String.join("; ", matchedAllergens);
            String crossJson = crossHazards.isEmpty() ? "无" : objectMapper.writeValueAsString(crossHazards);

            PersonalWarningLog logEntity = PersonalWarningLog.builder()
                    .userId(userId)
                    .dishIds(dishIdsStr)
                    .dishNames(dishNamesStr)
                    .warningLevel(warningLevel)
                    .matchedAllergens(allergensJson)
                    .matchedCrossHazards(crossJson)
                    .healthAdvice(String.join("\n", adviceList))
                    .createTime(LocalDateTime.now())
                    .build();
            save(logEntity);
        } catch (Exception e) {
            log.error("保存个性化预警日志失败: userId={}, error={}", userId, e.getMessage(), e);
        }

        log.info("个性化饮食预警评估完成: userId={}, warningLevel={}, allergenMatches={}, chronicRisks={}, crossHazards={}",
                userId, warningLevel, matchedAllergens.size(), matchedChronicRisks.size(), crossHazards.size());
        return PersonalWarningResultVO.builder()
                .userId(userId)
                .userName(user.getRealName() != null ? user.getRealName() : user.getUsername())
                .warningLevel(warningLevel)
                .warningBadge(warningBadge)
                .matchedAllergens(matchedAllergens)
                .matchedChronicRisks(matchedChronicRisks)
                .crossDishHazards(crossHazards)
                .healthAdviceList(adviceList)
                .mlEvaluation(mlResult)
                .build();
    }

    @Override
    public List<PersonalWarningLog> getUserWarningHistory(Long userId) {
        log.info("查询用户历史预警记录: userId={}", userId);
        return list(new LambdaQueryWrapper<PersonalWarningLog>()
                .eq(PersonalWarningLog::getUserId, userId)
                .orderByDesc(PersonalWarningLog::getCreateTime));
    }

    private static final Map<String, List<String>> ALLERGEN_SYNONYMS = Map.ofEntries(
            Map.entry("海鲜", List.of("海鲜", "水产", "海虾", "基围虾", "虾", "蟹", "贝", "鱼", "三文鱼", "刺身", "牡蛎", "蛤")),
            Map.entry("水产", List.of("水产", "海鲜", "海虾", "基围虾", "虾", "蟹", "贝", "鱼", "三文鱼", "刺身")),
            Map.entry("虾", List.of("虾", "海虾", "基围虾", "海鲜")),
            Map.entry("花生", List.of("花生", "花生碎", "花生酱", "花生油")),
            Map.entry("坚果", List.of("坚果", "核桃", "杏仁", "腰果", "松子", "榛子", "开心果")),
            Map.entry("大豆", List.of("大豆", "黄豆", "豆腐", "豆干", "豆浆", "豆制品", "酱油", "毛豆")),
            Map.entry("豆制品", List.of("豆制品", "大豆", "豆腐", "豆干", "豆浆")),
            Map.entry("牛奶", List.of("牛奶", "鲜牛奶", "乳制品", "奶油", "黄油", "奶酪", "酸奶")),
            Map.entry("乳制品", List.of("乳制品", "牛奶", "鲜牛奶", "奶油", "黄油", "奶酪", "酸奶")),
            Map.entry("奶", List.of("牛奶", "鲜牛奶", "乳制品", "奶茶", "奶酪")),
            Map.entry("鸡蛋", List.of("鸡蛋", "蛋", "蛋类", "鸭蛋", "蛋黄")),
            Map.entry("蛋", List.of("蛋", "鸡蛋", "蛋类", "鸭蛋")),
            Map.entry("小麦", List.of("小麦", "麸质", "面粉", "面条", "面包", "面食")),
            Map.entry("麸质", List.of("麸质", "小麦", "面粉", "面条", "面包")),
            Map.entry("芝麻", List.of("芝麻", "麻油", "芝麻酱"))
    );

    private List<String> resolveAllergenKeywords(String allergen) {
        String normalized = allergen.trim().toLowerCase(Locale.ROOT);
        Set<String> result = new LinkedHashSet<>();
        result.add(normalized);
        for (Map.Entry<String, List<String>> entry : ALLERGEN_SYNONYMS.entrySet()) {
            if (normalized.contains(entry.getKey()) || entry.getKey().contains(normalized)) {
                entry.getValue().forEach(v -> result.add(v.toLowerCase(Locale.ROOT)));
            }
        }
        return new ArrayList<>(result);
    }

    private boolean matchesAnyKeyword(String text, List<String> keywords) {
        if (text == null || text.isBlank()) {
            return false;
        }
        String lower = text.toLowerCase(Locale.ROOT);
        for (String kw : keywords) {
            if (lower.contains(kw)) {
                return true;
            }
        }
        return false;
    }
}
