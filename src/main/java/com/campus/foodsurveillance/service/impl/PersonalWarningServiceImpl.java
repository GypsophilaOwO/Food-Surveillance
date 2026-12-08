package com.campus.foodsurveillance.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.dto.MultiDishCrossCheckDTO;
import com.campus.foodsurveillance.dto.PersonalCheckDTO;
import com.campus.foodsurveillance.exception.AccessDeniedException;
import com.campus.foodsurveillance.exception.ResourceNotFoundException;
import com.campus.foodsurveillance.mapper.DrugFoodConflictMapper;
import com.campus.foodsurveillance.mapper.FoodDishMapper;
import com.campus.foodsurveillance.mapper.FoodIngredientMapper;
import com.campus.foodsurveillance.mapper.PersonalWarningLogMapper;
import com.campus.foodsurveillance.mapper.UserHealthMemberMapper;
import com.campus.foodsurveillance.mapper.UserMapper;
import com.campus.foodsurveillance.ml.MlFeatureVector;
import com.campus.foodsurveillance.ml.MlInferenceEngine;
import com.campus.foodsurveillance.model.*;
import com.campus.foodsurveillance.service.CrossHazardDetectionService;
import com.campus.foodsurveillance.service.DishIngredientRelationService;
import com.campus.foodsurveillance.service.PersonalWarningService;
import com.campus.foodsurveillance.service.UserHealthProfileService;
import com.campus.foodsurveillance.vo.CrossHazardDetailVO;
import com.campus.foodsurveillance.vo.DrugConflictMatchVO;
import com.campus.foodsurveillance.vo.MlPredictionResultVO;
import com.campus.foodsurveillance.vo.PersonalWarningResultVO;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.time.LocalDateTime;
import java.util.*;
import java.util.stream.Collectors;

@Slf4j
@Service
public class PersonalWarningServiceImpl extends ServiceImpl<PersonalWarningLogMapper, PersonalWarningLog> implements PersonalWarningService {

    private static final String DRUG_MEDICAL_DISCLAIMER =
            "药食相互作用依据 NMPA 药品说明书与中国临床药学共识整理，仅供日常膳食避雷参考，切勿自行停药或调整剂量，具体请遵医嘱或咨询药师。";

    private final UserMapper userMapper;
    private final UserHealthProfileService healthProfileService;
    private final FoodDishMapper dishMapper;
    private final FoodIngredientMapper ingredientMapper;
    private final DishIngredientRelationService relationService;
    private final CrossHazardDetectionService crossHazardDetectionService;
    private final MlInferenceEngine mlInferenceEngine;
    private final DrugFoodConflictMapper drugFoodConflictMapper;
    private final UserHealthMemberMapper userHealthMemberMapper;
    private final ObjectMapper objectMapper = new ObjectMapper();

    public PersonalWarningServiceImpl(
            UserMapper userMapper,
            UserHealthProfileService healthProfileService,
            FoodDishMapper dishMapper,
            FoodIngredientMapper ingredientMapper,
            DishIngredientRelationService relationService,
            CrossHazardDetectionService crossHazardDetectionService,
            MlInferenceEngine mlInferenceEngine) {
        this(userMapper, healthProfileService, dishMapper, ingredientMapper, relationService,
                crossHazardDetectionService, mlInferenceEngine, null, null);
    }

    public PersonalWarningServiceImpl(
            UserMapper userMapper,
            UserHealthProfileService healthProfileService,
            FoodDishMapper dishMapper,
            FoodIngredientMapper ingredientMapper,
            DishIngredientRelationService relationService,
            CrossHazardDetectionService crossHazardDetectionService,
            MlInferenceEngine mlInferenceEngine,
            DrugFoodConflictMapper drugFoodConflictMapper) {
        this(userMapper, healthProfileService, dishMapper, ingredientMapper, relationService,
                crossHazardDetectionService, mlInferenceEngine, drugFoodConflictMapper, null);
    }

    @Autowired
    public PersonalWarningServiceImpl(
            UserMapper userMapper,
            UserHealthProfileService healthProfileService,
            FoodDishMapper dishMapper,
            FoodIngredientMapper ingredientMapper,
            DishIngredientRelationService relationService,
            CrossHazardDetectionService crossHazardDetectionService,
            MlInferenceEngine mlInferenceEngine,
            DrugFoodConflictMapper drugFoodConflictMapper,
            UserHealthMemberMapper userHealthMemberMapper) {
        this.userMapper = userMapper;
        this.healthProfileService = healthProfileService;
        this.dishMapper = dishMapper;
        this.ingredientMapper = ingredientMapper;
        this.relationService = relationService;
        this.crossHazardDetectionService = crossHazardDetectionService;
        this.mlInferenceEngine = mlInferenceEngine;
        this.drugFoodConflictMapper = drugFoodConflictMapper;
        this.userHealthMemberMapper = userHealthMemberMapper;
    }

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
        String profileLabel = (user.getRealName() != null ? user.getRealName() : user.getUsername()) + " (本人档案)";
        String logMemberPrefix = "";
        if (dto.getMemberId() != null && userHealthMemberMapper != null) {
            UserHealthMember member = userHealthMemberMapper.selectById(dto.getMemberId());
            if (member == null) {
                throw new ResourceNotFoundException("指定的家庭成员健康档案不存在: " + dto.getMemberId());
            }
            if (!Objects.equals(member.getOwnerUserId(), userId)
                    && !"ADMIN".equalsIgnoreCase(UserContext.getCurrentUserRole())) {
                throw new AccessDeniedException("无权使用其他账号下的家庭成员健康档案");
            }
            profile = UserHealthProfile.builder()
                    .userId(userId)
                    .allergens(member.getAllergens())
                    .chronicConditions(member.getChronicConditions())
                    .metabolicTraits(member.getMetabolicTraits())
                    .currentMedications(member.getCurrentMedications())
                    .dietaryPreference(member.getDietaryPreference())
                    .emergencyContact(member.getEmergencyContact())
                    .emergencyPhone(member.getEmergencyPhone())
                    .build();
            profileLabel = member.getMemberName() + " (" + (member.getRelation() != null ? member.getRelation() : "家庭成员") + ")";
            logMemberPrefix = "[" + member.getMemberName() + "] ";
        }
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

        // 1. 过敏原碰撞检测 (支持食材名称、成分大类、GB 7718 代码、自定义过敏原清洗及同义词簇联合判定)
        Set<String> matchedAllergenSet = new LinkedHashSet<>();
        if (profile != null && profile.getAllergens() != null && !profile.getAllergens().isBlank()) {
            List<String> userAllergenList = Arrays.stream(profile.getAllergens().split("[,，、;；\\s]+"))
                    .map(this::normalizeCustomAllergen)
                    .filter(s -> !s.isEmpty())
                    .distinct()
                    .collect(Collectors.toList());

            for (String allergen : userAllergenList) {
                List<String> keywords = resolveAllergenKeywords(allergen);
                Set<String> targetCodes = resolveAllergenCodes(allergen);
                for (FoodIngredient ing : ingredients) {
                    boolean codeHit = ing.getAllergenCode() != null
                            && targetCodes.contains(ing.getAllergenCode().toUpperCase(Locale.ROOT));
                    boolean tagHit = ing.getClinicalTags() != null
                            && matchesAnyKeyword(ing.getClinicalTags(), keywords);
                    if (codeHit
                            || tagHit
                            || matchesAnyKeyword(ing.getName(), keywords)
                            || matchesAnyKeyword(ing.getCategory(), keywords)) {
                        String codeSuffix = ing.getAllergenCode() != null ? "·" + ing.getAllergenCode() : "";
                        matchedAllergenSet.add("成分【" + ing.getName() + "】(" + ing.getCategory() + codeSuffix + ")与您的过敏原【" + allergen + "】高度冲突！");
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
                long highPurineCount = ingredients.stream()
                        .filter(i -> "HIGH".equalsIgnoreCase(i.getPurineLevel())
                                || hasClinicalTag(i, "高嘌呤")
                                || hasClinicalTag(i, "高果糖升尿酸"))
                        .count();
                if (highPurineCount > 0) {
                    matchedChronicRisks.add("检测到 " + highPurineCount + " 种高嘌呤或高果糖负荷成分，增加痛风发作与尿酸波动风险！");
                    chronicConflictLevel = Math.max(chronicConflictLevel, 2);
                    totalPurine += highPurineCount * 30.0;
                }
            }

            // 糖尿病人群检测
            if (chronic.contains("糖")) {
                long highGiCount = ingredients.stream()
                        .filter(i -> "HIGH".equalsIgnoreCase(i.getGlycemicIndex()) || hasClinicalTag(i, "高糖"))
                        .count();
                if (highGiCount > 0) {
                    matchedChronicRisks.add("检测到 " + highGiCount + " 种高升糖指数(GI)或高添加糖成分，餐后血糖波动隐患大！");
                    chronicConflictLevel = Math.max(chronicConflictLevel, 2);
                    totalGlycemic += highGiCount * 25.0;
                }
            }

            // 高血压人群高钠检测
            if (chronic.contains("血压") || chronic.contains("高血压")) {
                List<String> highSodiumNames = ingredients.stream()
                        .filter(i -> hasClinicalTag(i, "高钠"))
                        .map(FoodIngredient::getName)
                        .distinct().limit(3).collect(Collectors.toList());
                if (!highSodiumNames.isEmpty()) {
                    matchedChronicRisks.add("检测到高钠负荷成分（" + String.join("、", highSodiumNames) + "），高血压人群宜减盐清淡搭配！");
                    chronicConflictLevel = Math.max(chronicConflictLevel, 1);
                }
            }

            // 高血脂/心血管人群高脂与饱和脂肪检测
            if (chronic.contains("血脂") || chronic.contains("心血管") || chronic.contains("冠心病") || chronic.contains("胆固醇")) {
                List<String> highFatNames = ingredients.stream()
                        .filter(i -> hasClinicalTag(i, "高饱和脂肪") || hasClinicalTag(i, "反式脂肪") || hasClinicalTag(i, "高胆固醇"))
                        .map(FoodIngredient::getName)
                        .distinct().limit(3).collect(Collectors.toList());
                if (!highFatNames.isEmpty()) {
                    matchedChronicRisks.add("检测到高饱和脂肪或高胆固醇成分（" + String.join("、", highFatNames) + "），建议控制份量并搭配高纤蔬菜！");
                    chronicConflictLevel = Math.max(chronicConflictLevel, 1);
                }
            }

            // 肾病/高钾人群高钾与高磷检测
            if (chronic.contains("肾") || chronic.contains("高钾")) {
                List<String> highKNames = ingredients.stream()
                        .filter(i -> hasClinicalTag(i, "高钾") || hasClinicalTag(i, "高磷"))
                        .map(FoodIngredient::getName)
                        .distinct().limit(3).collect(Collectors.toList());
                if (!highKNames.isEmpty()) {
                    matchedChronicRisks.add("检测到富钾或高磷负荷成分（" + String.join("、", highKNames) + "），肾功能不全及限钾人群需留意摄入量！");
                    chronicConflictLevel = Math.max(chronicConflictLevel, 2);
                }
            }

            // 肾结石高草酸检测
            if (chronic.contains("结石") && chronic.contains("肾")) {
                List<String> oxalateNames = ingredients.stream()
                        .filter(i -> hasClinicalTag(i, "高草酸"))
                        .map(FoodIngredient::getName)
                        .distinct().limit(3).collect(Collectors.toList());
                if (!oxalateNames.isEmpty()) {
                    matchedChronicRisks.add("检测到高草酸食材（" + String.join("、", oxalateNames) + "），草酸钙结石人群建议沸水焯烫后适量食用！");
                    chronicConflictLevel = Math.max(chronicConflictLevel, 1);
                }
            }

            // 甲亢限碘检测
            if (chronic.contains("甲亢")) {
                List<String> highIodineNames = ingredients.stream()
                        .filter(i -> hasClinicalTag(i, "高碘"))
                        .map(FoodIngredient::getName)
                        .distinct().limit(3).collect(Collectors.toList());
                if (!highIodineNames.isEmpty()) {
                    matchedChronicRisks.add("检测到高碘海藻食材（" + String.join("、", highIodineNames) + "），甲亢期间建议严格限碘！");
                    chronicConflictLevel = Math.max(chronicConflictLevel, 2);
                }
            }

            // 消化系统（胃溃疡/胃炎/胃食管反流）辛辣酒精咖啡因刺激检测
            if (chronic.contains("胃溃疡") || chronic.contains("胃炎") || chronic.contains("反流")) {
                List<String> irritantNames = ingredients.stream()
                        .filter(i -> hasClinicalTag(i, "辛辣刺激") || hasClinicalTag(i, "含酒精") || hasClinicalTag(i, "含咖啡因"))
                        .map(FoodIngredient::getName)
                        .distinct().limit(3).collect(Collectors.toList());
                if (!irritantNames.isEmpty()) {
                    matchedChronicRisks.add("检测到胃黏膜刺激成分（" + String.join("、", irritantNames) + "），胃溃疡/胃炎/反流人群宜选温和软食！");
                    chronicConflictLevel = Math.max(chronicConflictLevel, 1);
                }
            }

            // 脂肪肝/胆结石高脂酒精检测
            if (chronic.contains("脂肪肝") || chronic.contains("胆结石")) {
                List<String> liverFatNames = ingredients.stream()
                        .filter(i -> hasClinicalTag(i, "高饱和脂肪") || hasClinicalTag(i, "高胆固醇") || hasClinicalTag(i, "含酒精"))
                        .map(FoodIngredient::getName)
                        .distinct().limit(3).collect(Collectors.toList());
                if (!liverFatNames.isEmpty()) {
                    matchedChronicRisks.add("检测到高饱和脂肪/胆固醇或酒精成分（" + String.join("、", liverFatNames) + "），脂肪肝/胆结石人群宜低脂清淡！");
                    chronicConflictLevel = Math.max(chronicConflictLevel, 1);
                }
            }

            // 哮喘亚硫酸盐敏感检测
            if (chronic.contains("哮喘")) {
                List<String> sulfiteNames = ingredients.stream()
                        .filter(i -> hasClinicalTag(i, "哮喘/亚硫酸盐"))
                        .map(FoodIngredient::getName)
                        .distinct().limit(3).collect(Collectors.toList());
                if (!sulfiteNames.isEmpty()) {
                    matchedChronicRisks.add("检测到亚硫酸盐/二氧化硫类添加剂（" + String.join("、", sulfiteNames) + "），哮喘敏感人群谨防支气管痉挛！");
                    chronicConflictLevel = Math.max(chronicConflictLevel, 2);
                }
            }

            // 孕妇/哺乳期冷链生食、酒精与高汞鱼类检测
            if (chronic.contains("孕妇") || chronic.contains("哺乳")) {
                List<String> pregNames = ingredients.stream()
                        .filter(i -> hasClinicalTag(i, "含酒精") || hasClinicalTag(i, "重金属汞") || hasClinicalTag(i, "生食寄生虫"))
                        .map(FoodIngredient::getName)
                        .distinct().limit(3).collect(Collectors.toList());
                if (!pregNames.isEmpty()) {
                    matchedChronicRisks.add("检测到孕期/哺乳期重点规避成分（" + String.join("、", pregNames) + "），建议改为彻底烧熟、无酒精菜品！");
                    chronicConflictLevel = Math.max(chronicConflictLevel, 2);
                }
            }

            // 乳糖不耐受检测
            if (traits.contains("乳糖")) {
                boolean containsMilk = ingredients.stream()
                        .anyMatch(i -> (i.getName() != null && i.getName().contains("牛奶"))
                                || "乳制品".equals(i.getCategory())
                                || hasClinicalTag(i, "含乳糖"));
                if (containsMilk) {
                    matchedChronicRisks.add("检测到乳制品成分，可能引起乳糖不耐受性腹胀、肠绞痛及腹泻！");
                    chronicConflictLevel = Math.max(chronicConflictLevel, 1);
                }
            }

            // 蚕豆病(G6PD缺乏症)检测
            if (traits.contains("蚕豆") || traits.contains("G6PD")) {
                boolean containsFava = ingredients.stream()
                        .anyMatch(i -> (i.getName() != null && i.getName().contains("蚕豆"))
                                || (i.getDescription() != null && i.getDescription().contains("蚕豆")));
                if (containsFava) {
                    matchedChronicRisks.add("【极高危】检测到含蚕豆成分！G6PD缺乏症食用可诱发急性溶血性贫血！");
                    chronicConflictLevel = 3;
                }
            }

            // 苯丙酮尿症(PKU)检测
            if (traits.contains("苯丙酮") || traits.toUpperCase(Locale.ROOT).contains("PKU")) {
                boolean containsAspartame = ingredients.stream()
                        .anyMatch(i -> hasClinicalTag(i, "苯丙酮尿症")
                                || (i.getName() != null && i.getName().contains("阿斯巴甜")));
                if (containsAspartame) {
                    matchedChronicRisks.add("【极高危】检测到阿斯巴甜(含苯丙氨酸)，苯丙酮尿症(PKU)患者严禁食用！");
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

        // 4B. NMPA 临床药物-食物相互作用实时检测（仅当用户在健康档案登记了常用药时生效）
        List<DrugConflictMatchVO> matchedDrugConflicts = matchDrugFoodConflicts(profile, dishes, ingredients);
        boolean hasHighDrugConflict = matchedDrugConflicts.stream()
                .anyMatch(c -> "HIGH".equalsIgnoreCase(c.getSeverity()));
        boolean hasMediumDrugConflict = !matchedDrugConflicts.isEmpty();

        // 5. 判定最终综合预警等级
        String warningLevel;
        String warningBadge;
        List<String> adviceList = new ArrayList<>();

        if (!matchedAllergens.isEmpty() || chronicConflictLevel >= 3 || maxSeverity >= 4) {
            warningLevel = "RED_DANGER";
            warningBadge = "【红色高危警报】绝对禁食！";
            adviceList.add("请立即停止食用该套餐，存在急性严重不良反应/过敏休克危险！");
            adviceList.add("如已少量误食并出现呼吸困难或皮肤大面积红斑，请即刻联系校医院应急电话！");
        } else if (!matchedChronicRisks.isEmpty() || maxSeverity >= 3 || hasHighDrugConflict || "HIGH_HAZARD".equals(mlResult.getPredictedLevel())) {
            warningLevel = "ORANGE_WARN";
            warningBadge = hasHighDrugConflict
                    ? "【橙色中度预警】存在临床药食相互作用，建议替换菜品"
                    : "【橙色中度预警】建议替换菜品";
            adviceList.add(hasHighDrugConflict
                    ? "本餐含与您当前服药存在较强相互作用的食材，建议更换菜品或错峰调整饮食。"
                    : "当前搭配不利于您的健康代谢或存在成分交叉隐患，建议更换为清淡低敏菜品。");
        } else if (!crossHazards.isEmpty() || hasMediumDrugConflict || "MEDIUM_RISK".equals(mlResult.getPredictedLevel())) {
            warningLevel = "YELLOW_CARE";
            warningBadge = hasMediumDrugConflict
                    ? "【黄色服药间隔提醒】注意与服药错开时间"
                    : "【黄色轻度注意】注意摄入量";
            adviceList.add(hasMediumDrugConflict
                    ? "本餐食材可能影响当前所服药物的吸收或代谢，建议与服药间隔 2 小时以上或适量控制。"
                    : "当前菜品组合存在轻度营养或成分交叉关注项，建议控制食用量、多饮水或间隔搭配。");
        } else {
            warningLevel = "GREEN_SAFE";
            warningBadge = "【绿色安全适宜】营养均衡";
            adviceList.add("未检出成分交叉隐患与个人敏感原，菜品安全指数良好，可放心享用。");
        }

        for (DrugConflictMatchVO dc : matchedDrugConflicts) {
            adviceList.add("【用药膳食提醒 · " + dc.getDrugName() + " × " + dc.getMatchedFoodLabel() + "】"
                    + dc.getRecommendation());
        }

        if (mlResult.getPredictedAllergens() != null && !mlResult.getPredictedAllergens().isEmpty()) {
            List<String> highProbAllergens = mlResult.getPredictedAllergens().entrySet().stream()
                    .filter(entry -> entry.getValue() != null && entry.getValue() >= 0.70)
                    .map(entry -> entry.getKey() + "(" + Math.round(entry.getValue() * 100) + "%)")
                    .collect(Collectors.toList());
            if (!highProbAllergens.isEmpty()) {
                adviceList.add("【常见致敏成分提醒】本餐菜品配料中检测到可能含有的致敏成分：" + String.join("、", highProbAllergens) + "，敏感体质请留意确认。");
            }
        }

        // 5B. 单餐定量营养与钠/糖日推荐量估算（按标准餐份: 中餐现烹菜约 200g/份, 包装食品按 100g/份）
        Map<String, Object> mealNutritionSummary = buildMealNutritionSummary(dishes);
        if (mealNutritionSummary != null) {
            @SuppressWarnings("unchecked")
            List<String> nutAlerts = (List<String>) mealNutritionSummary.get("nutritionAlerts");
            if (nutAlerts != null) {
                adviceList.addAll(nutAlerts);
            }
        }

        // 6. 持久化记录到数据库日志表
        try {
            String dishNamesStr = logMemberPrefix + dishes.stream().map(FoodDish::getDishName).collect(Collectors.joining(" + "));
            String dishIdsStr = dto.getDishIds().stream().map(String::valueOf).collect(Collectors.joining(","));
            String allergensJson = matchedAllergens.isEmpty() ? "无" : String.join("; ", matchedAllergens);
            String crossJson = crossHazards.isEmpty() ? "无" : objectMapper.writeValueAsString(crossHazards);
            String drugJson = matchedDrugConflicts.isEmpty() ? null : objectMapper.writeValueAsString(matchedDrugConflicts);

            PersonalWarningLog logEntity = PersonalWarningLog.builder()
                    .userId(userId)
                    .dishIds(dishIdsStr)
                    .dishNames(dishNamesStr)
                    .warningLevel(warningLevel)
                    .matchedAllergens(allergensJson)
                    .matchedCrossHazards(crossJson)
                    .matchedDrugConflicts(drugJson)
                    .healthAdvice(String.join("\n", adviceList))
                    .createTime(LocalDateTime.now())
                    .build();
            save(logEntity);
        } catch (Exception e) {
            log.error("保存个性化预警日志失败: userId={}, error={}", userId, e.getMessage(), e);
        }

        log.info("个性化饮食预警评估完成: userId={}, warningLevel={}, allergenMatches={}, chronicRisks={}, crossHazards={}, drugConflicts={}",
                userId, warningLevel, matchedAllergens.size(), matchedChronicRisks.size(), crossHazards.size(), matchedDrugConflicts.size());
        return PersonalWarningResultVO.builder()
                .userId(userId)
                .userName(user.getRealName() != null ? user.getRealName() : user.getUsername())
                .profileLabel(profileLabel)
                .warningLevel(warningLevel)
                .warningBadge(warningBadge)
                .matchedAllergens(matchedAllergens)
                .matchedChronicRisks(matchedChronicRisks)
                .crossDishHazards(crossHazards)
                .matchedDrugConflicts(matchedDrugConflicts)
                .medicalDisclaimer(matchedDrugConflicts.isEmpty() ? null : DRUG_MEDICAL_DISCLAIMER)
                .healthAdviceList(adviceList)
                .mealNutritionSummary(mealNutritionSummary)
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

    private static final Set<String> EMPTY_ALLERGEN_TOKENS = Set.of("无", "没有", "暂无", "未知", "none", "null", "n/a", "-");

    private static final Map<String, List<String>> ALLERGEN_SYNONYMS = Map.ofEntries(
            Map.entry("海鲜", List.of("海鲜", "水产", "海虾", "基围虾", "虾", "蟹", "贝", "鱼", "三文鱼", "刺身", "牡蛎", "生蚝", "蛤", "鱿鱼", "章鱼")),
            Map.entry("水产", List.of("水产", "海鲜", "海虾", "基围虾", "虾", "蟹", "贝", "鱼", "三文鱼", "刺身")),
            Map.entry("虾", List.of("虾", "海虾", "基围虾", "虾仁", "虾皮", "海米", "小龙虾", "虾酱")),
            Map.entry("蟹", List.of("蟹", "螃蟹", "梭子蟹", "大闸蟹", "蟹黄")),
            Map.entry("贝", List.of("贝", "贝类", "扇贝", "蛤蜊", "生蚝", "牡蛎", "花甲", "干贝", "瑶柱", "蚝油")),
            Map.entry("花生", List.of("花生", "花生碎", "花生酱", "花生油")),
            Map.entry("坚果", List.of("坚果", "核桃", "巴旦木", "杏仁", "扁桃仁", "腰果", "松子", "榛子", "开心果")),
            Map.entry("杏仁", List.of("杏仁", "巴旦木", "扁桃仁")),
            Map.entry("大豆", List.of("大豆", "黄豆", "豆腐", "豆干", "千张", "腐竹", "豆浆", "豆制品", "酱油", "毛豆", "纳豆", "味噌", "豆瓣酱", "大豆卵磷脂")),
            Map.entry("豆制品", List.of("豆制品", "大豆", "豆腐", "豆干", "千张", "腐竹", "豆浆", "油豆腐")),
            Map.entry("牛奶", List.of("牛奶", "鲜牛奶", "乳制品", "奶油", "稀奶油", "淡奶油", "黄油", "奶酪", "芝士", "酸奶", "炼乳", "奶粉", "奶茶", "冰淇淋")),
            Map.entry("乳制品", List.of("乳制品", "牛奶", "鲜牛奶", "奶油", "黄油", "奶酪", "芝士", "酸奶", "炼乳", "奶粉")),
            Map.entry("奶", List.of("牛奶", "鲜牛奶", "乳制品", "奶茶", "奶酪", "酸奶", "奶油")),
            Map.entry("鸡蛋", List.of("鸡蛋", "蛋", "蛋类", "鸭蛋", "皮蛋", "咸鸭蛋", "鹌鹑蛋", "蛋黄", "蛋黄酱", "沙拉酱")),
            Map.entry("蛋", List.of("蛋", "鸡蛋", "蛋类", "鸭蛋", "鹌鹑蛋", "蛋黄")),
            Map.entry("小麦", List.of("小麦", "麸质", "面粉", "面条", "拉面", "面包", "吐司", "馒头", "饺子", "馄饨", "意面", "面食")),
            Map.entry("麸质", List.of("麸质", "小麦", "面粉", "大麦", "燕麦", "麦芽", "面条", "面包", "意面")),
            Map.entry("芝麻", List.of("芝麻", "黑芝麻", "白芝麻", "麻油", "芝麻酱", "麻酱")),
            // 常见非八大类自定义过敏原别名簇
            Map.entry("芒果", List.of("芒果", "杨枝甘露", "芒果汁")),
            Map.entry("猕猴桃", List.of("猕猴桃", "奇异果")),
            Map.entry("奇异果", List.of("奇异果", "猕猴桃")),
            Map.entry("西红柿", List.of("西红柿", "番茄", "番茄酱", "茄汁")),
            Map.entry("番茄", List.of("番茄", "西红柿", "番茄酱", "茄汁")),
            Map.entry("菠萝", List.of("菠萝", "凤梨")),
            Map.entry("凤梨", List.of("凤梨", "菠萝")),
            Map.entry("土豆", List.of("土豆", "马铃薯", "薯条", "薯片")),
            Map.entry("马铃薯", List.of("马铃薯", "土豆")),
            Map.entry("红薯", List.of("红薯", "番薯", "地瓜", "红薯粉")),
            Map.entry("香菜", List.of("香菜", "芫荽")),
            Map.entry("酒精", List.of("酒精", "料酒", "黄酒", "啤酒", "白酒", "红酒", "果酒", "酒酿", "醉")),
            Map.entry("酒", List.of("酒精", "料酒", "黄酒", "啤酒", "白酒", "红酒", "果酒")),
            Map.entry("味精", List.of("味精", "谷氨酸钠", "鸡精", "e621")),
            Map.entry("辣椒", List.of("辣椒", "剁椒", "辣椒酱", "豆瓣酱", "辣油")),
            Map.entry("大蒜", List.of("大蒜", "蒜蓉", "蒜香", "蒜苔", "蒜薹")),
            Map.entry("亚硫酸盐", List.of("亚硫酸盐", "二氧化硫", "焦亚硫酸钠", "亚硫酸钠", "e220", "e223"))
    );

    private String normalizeCustomAllergen(String raw) {
        if (raw == null) return "";
        String cleaned = raw.trim()
                .replaceAll("^(对|忌吃|忌食|忌|不吃|不能吃|严禁|禁止)+", "")
                .replaceAll("(过敏源|致敏原|过敏|不耐受|禁忌)+$", "")
                .trim();
        if (cleaned.isEmpty() || EMPTY_ALLERGEN_TOKENS.contains(cleaned.toLowerCase(Locale.ROOT))) {
            return "";
        }
        return cleaned;
    }

    private List<String> resolveAllergenKeywords(String allergen) {
        String normalized = normalizeCustomAllergen(allergen).toLowerCase(Locale.ROOT);
        if (normalized.isEmpty()) {
            return Collections.emptyList();
        }
        Set<String> result = new LinkedHashSet<>();
        result.add(normalized);
        for (Map.Entry<String, List<String>> entry : ALLERGEN_SYNONYMS.entrySet()) {
            String key = entry.getKey();
            // 仅当长度>=2或完全相等时扩展，避免单字误拉宽无关簇
            if (normalized.equals(key)
                    || (key.length() >= 2 && normalized.contains(key))
                    || (normalized.length() >= 2 && key.contains(normalized))) {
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

    /**
     * 结合 NMPA 64 条临床药物-食物相互作用库，匹配用户当前常用药与本餐菜品/原料
     */
    private List<DrugConflictMatchVO> matchDrugFoodConflicts(
            UserHealthProfile profile,
            List<FoodDish> dishes,
            List<FoodIngredient> ingredients) {
        if (drugFoodConflictMapper == null || profile == null
                || profile.getCurrentMedications() == null || profile.getCurrentMedications().isBlank()) {
            return Collections.emptyList();
        }
        List<String> userDrugs = Arrays.stream(profile.getCurrentMedications().split("[,，、;；\\s]+"))
                .map(String::trim)
                .filter(s -> !s.isEmpty() && !"无".equals(s))
                .distinct()
                .collect(Collectors.toList());
        if (userDrugs.isEmpty()) {
            return Collections.emptyList();
        }

        List<DrugFoodConflict> allConflicts = drugFoodConflictMapper.selectList(null);
        if (allConflicts == null || allConflicts.isEmpty()) {
            return Collections.emptyList();
        }

        List<DrugConflictMatchVO> matches = new ArrayList<>();
        Set<String> seenCodes = new HashSet<>();

        for (DrugFoodConflict conflict : allConflicts) {
            if (conflict.getDrugName() == null || seenCodes.contains(conflict.getConflictCode())) {
                continue;
            }
            boolean drugHit = userDrugs.stream().anyMatch(
                    ud -> conflict.getDrugName().equalsIgnoreCase(ud)
                            || conflict.getDrugName().contains(ud)
                            || ud.contains(conflict.getDrugName())
            );
            if (!drugHit || conflict.getFoodKeywords() == null) {
                continue;
            }

            String matchedFood = findMatchedFoodForDrugConflict(conflict.getFoodKeywords(), dishes, ingredients);
            if (matchedFood != null) {
                seenCodes.add(conflict.getConflictCode());
                matches.add(DrugConflictMatchVO.builder()
                        .conflictCode(conflict.getConflictCode())
                        .drugName(conflict.getDrugName())
                        .drugCategory(conflict.getDrugCategory())
                        .matchedFoodLabel(matchedFood)
                        .mechanism(conflict.getMechanism())
                        .severity(conflict.getSeverity())
                        .description(conflict.getDescription())
                        .recommendation(conflict.getRecommendation())
                        .sourceReference(conflict.getSourceReference())
                        .build());
            }
        }
        matches.sort(Comparator.comparingInt(m -> "HIGH".equalsIgnoreCase(m.getSeverity()) ? 0 : 1));
        return matches;
    }

    private String findMatchedFoodForDrugConflict(
            String foodKeywordsRaw,
            List<FoodDish> dishes,
            List<FoodIngredient> ingredients) {
        List<String> keywords = Arrays.stream(foodKeywordsRaw.split("[、,，;；\\s]+"))
                .map(String::trim)
                .filter(s -> !s.isEmpty())
                .collect(Collectors.toList());

        Set<String> matchedLabels = new LinkedHashSet<>();
        for (String kw : keywords) {
            // 1. 抽象营养/膳食属性映射
            if ("高嘌呤".equals(kw)) {
                for (FoodIngredient ing : ingredients) {
                    if ("HIGH".equalsIgnoreCase(ing.getPurineLevel())) {
                        matchedLabels.add(ing.getName() + "(高嘌呤)");
                    }
                }
                continue;
            }
            if ("高钾".equals(kw) || "钾".equals(kw)) {
                for (FoodIngredient ing : ingredients) {
                    if (hasClinicalTag(ing, "高钾")
                            || (ing.getName() != null && List.of("菠菜", "西红柿", "番茄", "土豆", "香菇", "蘑菇", "核桃", "香蕉", "西兰花").stream()
                            .anyMatch(k -> ing.getName().contains(k)))) {
                        matchedLabels.add(ing.getName() + "(富钾)");
                    }
                }
                continue;
            }
            if ("高脂".equals(kw)) {
                for (FoodDish d : dishes) {
                    if ((d.getCookingMethod() != null && d.getCookingMethod().contains("油炸"))
                            || (d.getDishName() != null && (d.getDishName().contains("炸") || d.getDishName().contains("红烧肉")))) {
                        matchedLabels.add(d.getDishName() + "(高脂)");
                    }
                }
                for (FoodIngredient ing : ingredients) {
                    if (hasClinicalTag(ing, "高脂") || hasClinicalTag(ing, "高饱和脂肪")
                            || (ing.getName() != null && (ing.getName().contains("黄油") || ing.getName().contains("氢化植物油") || ing.getName().contains("棕榈油")))) {
                        matchedLabels.add(ing.getName() + "(高脂)");
                    }
                }
                continue;
            }
            if ("高钠".equals(kw) || "高盐".equals(kw)) {
                for (FoodIngredient ing : ingredients) {
                    if (hasClinicalTag(ing, "高钠")) {
                        matchedLabels.add(ing.getName() + "(高钠)");
                    }
                }
                continue;
            }

            // 2. 精确、同义词簇与结构化临床标签匹配食材名称、分类及菜名
            List<String> expanded = expandDrugFoodKeyword(kw);
            for (FoodIngredient ing : ingredients) {
                if (ing.getName() != null && expanded.stream().anyMatch(e -> ing.getName().toLowerCase(Locale.ROOT).contains(e))) {
                    matchedLabels.add(ing.getName());
                } else if (("牛奶".equals(kw) || "乳制品".equals(kw) || "酸奶".equals(kw))
                        && ("乳制品".equals(ing.getCategory()) || hasClinicalTag(ing, "高钙螯合药物"))) {
                    matchedLabels.add(ing.getName());
                } else if ((kw.contains("酒精") || "白酒".equals(kw) || "啤酒".equals(kw) || "红酒".equals(kw))
                        && hasClinicalTag(ing, "含酒精")) {
                    matchedLabels.add(ing.getName() + "(含酒精)");
                } else if ((kw.contains("咖啡") || kw.contains("浓茶"))
                        && hasClinicalTag(ing, "含咖啡因")) {
                    matchedLabels.add(ing.getName() + "(含咖啡因)");
                } else if ((kw.contains("西柚") || kw.contains("葡萄柚"))
                        && hasClinicalTag(ing, "CYP3A4")) {
                    matchedLabels.add(ing.getName());
                } else if (kw.contains("酪胺") && hasClinicalTag(ing, "含酪胺")) {
                    matchedLabels.add(ing.getName() + "(含酪胺)");
                } else if ((kw.contains("绿叶") || kw.contains("维生素K")) && hasClinicalTag(ing, "含维生素K")) {
                    matchedLabels.add(ing.getName() + "(含维生素K)");
                }
            }
            for (FoodDish dish : dishes) {
                if (dish.getDishName() != null && expanded.stream().anyMatch(e -> dish.getDishName().toLowerCase(Locale.ROOT).contains(e))) {
                    matchedLabels.add(dish.getDishName());
                }
            }
        }
        if (matchedLabels.isEmpty()) {
            return null;
        }
        return matchedLabels.stream().limit(3).collect(Collectors.joining("、"));
    }

    private List<String> expandDrugFoodKeyword(String kw) {
        String low = kw.toLowerCase(Locale.ROOT);
        if (low.contains("酒精") || low.equals("白酒") || low.equals("啤酒") || low.equals("红酒")) {
            return List.of("酒精", "料酒", "啤酒", "白酒", "红酒", "酒酿", "醉虾", "醉蟹", "黄酒");
        }
        if (low.equals("牛奶") || low.equals("酸奶")) {
            return List.of("牛奶", "鲜牛奶", "奶茶", "酸奶", "奶酪", "芝士", "稀奶油");
        }
        if (low.equals("番茄")) {
            return List.of("番茄", "西红柿");
        }
        if (low.equals("坚果")) {
            return List.of("坚果", "核桃", "花生", "杏仁", "腰果", "芝麻");
        }
        if (low.equals("海鲜")) {
            return List.of("海鲜", "海虾", "基围虾", "三文鱼", "海鱼", "贝类");
        }
        if (low.equals("动物内脏")) {
            return List.of("动物内脏", "猪肝", "内脏", "腰花", "猪肚", "肥肠");
        }
        return List.of(low);
    }

    private Map<String, Object> buildMealNutritionSummary(List<FoodDish> dishes) {
        if (dishes == null || dishes.isEmpty()) {
            return null;
        }
        double totalKcal = 0.0;
        double totalProtein = 0.0;
        double totalFat = 0.0;
        double totalSodiumMg = 0.0;
        double totalSugarG = 0.0;
        int counted = 0;

        for (FoodDish d : dishes) {
            if (d.getEnergyKcal() == null && d.getSodiumMg() == null && d.getSugarG() == null) {
                continue;
            }
            counted++;
            // 标准餐份换算系数：中餐现烹主菜按 200g/份(2.0x 100g)，进口包装食品按 100g/份(1.0x)
            double factor = "US".equalsIgnoreCase(d.getDataDomain()) ? 1.0 : 2.0;
            if (d.getEnergyKcal() != null) totalKcal += d.getEnergyKcal().doubleValue() * factor;
            if (d.getProteinG() != null) totalProtein += d.getProteinG().doubleValue() * factor;
            if (d.getFatG() != null) totalFat += d.getFatG().doubleValue() * factor;
            if (d.getSodiumMg() != null) totalSodiumMg += d.getSodiumMg().doubleValue() * factor;
            if (d.getSugarG() != null) totalSugarG += d.getSugarG().doubleValue() * factor;
        }
        if (counted == 0) {
            return null;
        }

        double sodiumNrvPct = Math.round((totalSodiumMg / 2000.0) * 1000.0) / 10.0;
        double sugarWhoPct = Math.round((totalSugarG / 25.0) * 1000.0) / 10.0;
        List<String> alerts = new ArrayList<>();
        if (totalSodiumMg >= 1200.0) {
            alerts.add(String.format("【定量控钠提醒】本餐估算总钠约 %.0f mg（已占 GB 28050 每日参考值 %.1f%%），建议少喝浓汤、多喝白水。", totalSodiumMg, sodiumNrvPct));
        }
        if (totalSugarG >= 25.0) {
            alerts.add(String.format("【定量控糖提醒】本餐估算总糖约 %.1f g（已达 WHO 每日游离糖上限 25g 的 %.1f%%），建议替换为无糖茶饮。", totalSugarG, sugarWhoPct));
        }

        Map<String, Object> summary = new LinkedHashMap<>();
        summary.put("dishCount", counted);
        summary.put("basis", "中餐按每道约 200g、包装食品按 100g 标准餐份估算");
        summary.put("totalKcal", Math.round(totalKcal * 10.0) / 10.0);
        summary.put("totalProteinG", Math.round(totalProtein * 10.0) / 10.0);
        summary.put("totalFatG", Math.round(totalFat * 10.0) / 10.0);
        summary.put("totalSodiumMg", Math.round(totalSodiumMg * 10.0) / 10.0);
        summary.put("totalSugarG", Math.round(totalSugarG * 10.0) / 10.0);
        summary.put("sodiumNrvPercent", sodiumNrvPct);
        summary.put("sugarWhoPercent", sugarWhoPct);
        summary.put("nutritionAlerts", alerts);
        return summary;
    }

    private boolean hasClinicalTag(FoodIngredient ing, String tagKeyword) {
        return ing != null
                && ing.getClinicalTags() != null
                && ing.getClinicalTags().contains(tagKeyword);
    }

    private Set<String> resolveAllergenCodes(String allergen) {
        if (allergen == null || allergen.isBlank()) {
            return Collections.emptySet();
        }
        String a = allergen.trim();
        Set<String> codes = new HashSet<>();
        if (a.contains("小麦") || a.contains("麸质") || a.contains("面筋")) codes.add("A01");
        if (a.contains("海鲜") || a.contains("甲壳") || a.contains("虾") || a.contains("蟹")) codes.add("A02");
        if (a.contains("蛋")) codes.add("A03");
        if (a.contains("海鲜") || a.contains("鱼")) codes.add("A04");
        if (a.contains("花生")) codes.add("A05");
        if (a.contains("大豆") || a.contains("黄豆") || a.contains("豆制品")) codes.add("A06");
        if (a.contains("奶") || a.contains("乳")) codes.add("A07");
        if (a.contains("坚果") || a.contains("核桃") || a.contains("腰果") || a.contains("杏仁") || a.contains("开心果")) codes.add("A08");
        return codes;
    }
}
