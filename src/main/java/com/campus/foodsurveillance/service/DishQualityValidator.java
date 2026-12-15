package com.campus.foodsurveillance.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.dto.DishCreateDTO;
import com.campus.foodsurveillance.mapper.CanteenStallMapper;
import com.campus.foodsurveillance.mapper.FoodDishMapper;
import com.campus.foodsurveillance.mapper.FoodHazardControlGuideMapper;
import com.campus.foodsurveillance.mapper.FoodIngredientMapper;
import com.campus.foodsurveillance.model.CanteenStall;
import com.campus.foodsurveillance.model.FoodDish;
import com.campus.foodsurveillance.model.FoodHazardControlGuide;
import com.campus.foodsurveillance.model.FoodIngredient;
import com.campus.foodsurveillance.vo.DishValidationResultVO;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.extern.slf4j.Slf4j;
import org.springframework.core.io.ClassPathResource;
import org.springframework.lang.Nullable;
import org.springframework.stereotype.Component;

import java.io.InputStream;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * 菜品与配方录入/编辑统一质量门禁引擎：
 * 1. 防乱码 / 防敷衍占位 / 存在性与同档口重名 / 同配方去重 / 配方防凑数校验
 * 2. 菜名与配料分级语义一致性核验（基于同义词簇 + 大类 + GB 7718 致敏原编码 + 传统中华菜名豁免）
 * 3. 定量营养 5 字段（热量/蛋白/脂肪/钠/糖）合理性检验与按成分自动兜底估算
 * 4. 实时完整度打分 + 检查清单 + 后厨 CCP 红线预检
 */
@Slf4j
@Component
public class DishQualityValidator {

    private static final Pattern PURE_NUM_OR_PUNCT = Pattern.compile("^[\\d\\p{Punct}\\s·—_\\-~!@#$%^&*()+=]+$");
    private static final Pattern REPEATED_SINGLE_CHAR = Pattern.compile("^(.)\\1{2,}$");
    private static final Pattern KEYBOARD_MASH = Pattern.compile("(?i)(asdf|qwer|zxcv|hjkl|uiop|yuiop|fghj|vbnm|12345|67890|abcde)");

    private static final Set<String> PLACEHOLDER_WORDS = Set.of(
            "测试", "测试菜", "测试菜品", "测试食品", "test", "demo", "sample", "abc", "aaa", "xxx", "zzz",
            "随便", "乱填", "无", "无名", "未知", "待定", "占位", "哈哈哈", "呵呵", "嘻嘻", "null", "none", "n/a"
    );

    private static final Set<String> NON_SUBSTANTIVE_CATEGORIES = Set.of("调味品与油脂", "食品添加剂");
    private static final Set<String> LIGHT_DISH_CATEGORIES = Set.of("饮品", "酱料调味", "烘烤零食");

    /** 传统非字面菜名意象豁免，防止“鱼香肉丝必须含鱼”这类误杀 */
    private static final List<String> TRADITIONAL_NAME_EXEMPTIONS = List.of(
            "鱼香", "虎皮", "狮子头", "蚂蚁上树", "夫妻肺片", "松鼠", "老婆饼",
            "佛跳墙", "毛血旺", "口水", "叫花", "东坡", "宫保", "麻婆", "地三鲜", "锅包"
    );

    /** 红线：菜名明确含高危致敏原或天然毒素核心食材，必须在配方中关联对应成分/同类/致敏原编码 */
    private record RedAnchor(
            String label,
            List<String> nameTriggers,
            List<String> ingredientKeywords,
            Set<String> acceptedCategories,
            Set<String> acceptedAllergenCodes
    ) {}

    private static final List<RedAnchor> RED_LINE_ANCHORS = List.of(
            new RedAnchor("花生(A05致敏原)", List.of("花生", "peanut"),
                    List.of("花生", "peanut"), Set.of(), Set.of("A05")),
            new RedAnchor("虾蟹贝类水产(A02致敏原)", List.of("海虾", "基围虾", "大虾", "鲜虾", "虾仁", "龙虾", "螃蟹", "蟹黄", "花蛤", "蛤蜊", "生蚝", "牡蛎", "扇贝", "海鲜", "shrimp", "crab"),
                    List.of("虾", "蟹", "贝", "蛤", "蚝", "牡蛎", "鱿鱼", "章鱼", "海参", "水产", "海鲜", "shrimp", "crab"),
                    Set.of("水产海鲜"), Set.of("A02")),
            new RedAnchor("鱼类水产(A04致敏原)", List.of("三文鱼", "鳕鱼", "金枪鱼", "鲈鱼", "鳗鱼", "带鱼", "鲫鱼", "鲤鱼", "草鱼", "鲷鱼", "桂鱼", "酸菜鱼", "水煮鱼", "烤鱼", "salmon", "tuna"),
                    List.of("鱼", "三文鱼", "鳕鱼", "金枪鱼", "鲈鱼", "鱼肉", "salmon", "tuna", "fish"),
                    Set.of("水产海鲜"), Set.of("A04")),
            new RedAnchor("乳制品(A07致敏原)", List.of("鲜奶", "牛奶", "酸奶", "芝士", "奶酪", "奶油", "拿铁", "奶茶", "cheese", "milk", "cream", "yogurt"),
                    List.of("奶", "乳", "芝士", "奶酪", "黄油", "炼乳", "milk", "cheese", "cream", "dairy", "yogurt"),
                    Set.of("乳制品"), Set.of("A07")),
            new RedAnchor("树坚果(A08致敏原)", List.of("核桃", "巴旦木", "扁桃仁", "杏仁", "腰果", "开心果", "榛子", "夏威夷果", "坚果", "almond", "walnut", "cashew"),
                    List.of("核桃", "巴旦木", "扁桃仁", "杏仁", "腰果", "开心果", "榛子", "坚果", "almond", "walnut", "cashew"),
                    Set.of(), Set.of("A08")),
            new RedAnchor("蛋类(A03致敏原)", List.of("鸡蛋", "鸭蛋", "咸蛋", "皮蛋", "鹌鹑蛋", "炒蛋", "蒸蛋", "荷包蛋", "蛋花", "蛋挞", "egg"),
                    List.of("蛋", "鸡蛋", "鸭蛋", "皮蛋", "蛋黄", "蛋白", "egg"),
                    Set.of("蛋类"), Set.of("A03")),
            new RedAnchor("四季豆/扁豆(天然毒素CCP)", List.of("四季豆", "扁豆", "刀豆", "芸豆"),
                    List.of("四季豆", "扁豆", "豆角", "芸豆", "刀豆"),
                    Set.of(), Set.of()),
            new RedAnchor("木耳/银耳/湿米粉(米酵菌酸CCP)", List.of("木耳", "银耳", "湿米粉", "湿河粉", "炒河粉", "河粉"),
                    List.of("木耳", "银耳", "河粉", "米粉", "米线", "粿条"),
                    Set.of(), Set.of()),
            new RedAnchor("动物内脏/血制品(高嘌呤关注)", List.of("猪肝", "鸡肝", "鸭血", "猪血", "肥肠", "腰花", "毛肚"),
                    List.of("肝", "血", "肠", "腰", "内脏", "肚"),
                    Set.of(), Set.of())
    );

    /** 黄线：常见非致敏主食材柔和提示（不阻断保存） */
    private static final Map<String, List<String>> SOFT_MAIN_INGREDIENT_CLUSTERS = Map.ofEntries(
            Map.entry("番茄/西红柿", List.of("番茄", "西红柿", "圣女果", "tomato")),
            Map.entry("土豆/马铃薯", List.of("土豆", "马铃薯", "洋芋", "薯条", "potato")),
            Map.entry("牛肉", List.of("牛肉", "肥牛", "牛腩", "牛排", "beef")),
            Map.entry("猪肉", List.of("猪肉", "五花肉", "排骨", "里脊", "腊肉", "腊肠", "叉烧", "pork")),
            Map.entry("鸡肉", List.of("鸡肉", "鸡胸", "鸡腿", "鸡丁", "鸡翅", "烤鸡", "chicken")),
            Map.entry("菠菜", List.of("菠菜", "spinach")),
            Map.entry("豆腐/豆制品", List.of("豆腐", "豆干", "千张", "腐竹", "豆皮", "tofu"))
    );

    private static final Map<String, double[]> CATEGORY_NUTRITION_BASELINE = Map.ofEntries(
            // {kcal, proteinG, fatG, sodiumMg, sugarG} per 100g
            Map.entry("热炒", new double[]{145.0, 9.5, 8.2, 520.0, 2.8}),
            Map.entry("凉拌菜", new double[]{72.0, 3.8, 4.2, 460.0, 2.5}),
            Map.entry("汤煲", new double[]{68.0, 5.2, 2.6, 390.0, 1.4}),
            Map.entry("面点主食", new double[]{215.0, 7.2, 3.4, 340.0, 3.2}),
            Map.entry("饮品", new double[]{46.0, 1.2, 0.8, 35.0, 8.5}),
            Map.entry("预制即食", new double[]{185.0, 9.8, 8.8, 620.0, 4.2}),
            Map.entry("熟食肉禽", new double[]{228.0, 18.5, 14.5, 780.0, 2.6}),
            Map.entry("乳制品", new double[]{115.0, 5.8, 6.2, 120.0, 6.8}),
            Map.entry("烘烤零食", new double[]{385.0, 7.5, 16.5, 310.0, 18.0}),
            Map.entry("酱料调味", new double[]{165.0, 3.5, 9.5, 1280.0, 8.5})
    );

    private final CanteenStallMapper stallMapper;
    private final FoodDishMapper dishMapper;
    private final FoodIngredientMapper ingredientMapper;
    private final FoodHazardControlGuideMapper guideMapper;
    private final List<Set<String>> synonymClusters;

    public DishQualityValidator(
            CanteenStallMapper stallMapper,
            FoodDishMapper dishMapper,
            FoodIngredientMapper ingredientMapper,
            @Nullable FoodHazardControlGuideMapper guideMapper) {
        this.stallMapper = stallMapper;
        this.dishMapper = dishMapper;
        this.ingredientMapper = ingredientMapper;
        this.guideMapper = guideMapper;
        this.synonymClusters = loadSynonymClusters();
    }

    public DishValidationResultVO validateAndEstimate(DishCreateDTO dto, @Nullable Long editingDishId) {
        List<String> hardErrors = new ArrayList<>();
        List<String> softWarnings = new ArrayList<>();

        if (dto == null) {
            hardErrors.add("菜品提交参数不能为空");
            return buildEmptyFailure(hardErrors);
        }

        // 1. 档口存在性与数据域解析
        CanteenStall stall = dto.getStallId() != null ? stallMapper.selectById(dto.getStallId()) : null;
        if (stall == null) {
            hardErrors.add("所属餐饮档口不存在，请选择有效的纳管档口");
        }
        String domain = normalizeDomain(dto.getDataDomain());
        if (domain == null && stall != null) {
            domain = normalizeDomain(stall.getDataDomain());
        }
        if (domain == null) {
            domain = "CN";
        }
        boolean isUs = "US".equals(domain);

        // 2. 菜名反乱码 / 防占位词 / 同档口重名校验
        boolean basicInfoPassed = true;
        String dishName = dto.getDishName() != null ? dto.getDishName().trim() : "";
        if (dishName.length() < 2 || dishName.length() > 80) {
            hardErrors.add("菜品名称长度须在 2~80 个字符之间");
            basicInfoPassed = false;
        } else if (isJunkText(dishName)) {
            hardErrors.add("菜品名称疑似乱码或测试占位词（「" + dishName + "」），请填写真实规范的菜品或商品名称");
            basicInfoPassed = false;
        } else if (stall != null) {
            LambdaQueryWrapper<FoodDish> dupQuery = new LambdaQueryWrapper<FoodDish>()
                    .eq(FoodDish::getStallId, stall.getId())
                    .eq(FoodDish::getDishName, dishName);
            if (editingDishId != null) {
                dupQuery.ne(FoodDish::getId, editingDishId);
            }
            Long dupCnt = dishMapper.selectCount(dupQuery);
            if (dupCnt != null && dupCnt > 0) {
                hardErrors.add("该档口下已存在同名菜品「" + dishName + "」，请勿重复录入（如需调整请直接编辑原菜品）");
                basicInfoPassed = false;
            }
        }

        String category = dto.getCategory() != null ? dto.getCategory().trim() : "";
        if (category.isEmpty() || isJunkText(category)) {
            hardErrors.add("请选择规范的菜品分类");
            basicInfoPassed = false;
        }

        // 售价合理范围校验
        if (dto.getPrice() != null) {
            double p = dto.getPrice().doubleValue();
            double minP = isUs ? 0.1 : 0.5;
            double maxP = isUs ? 200.0 : 500.0;
            if (p < minP || p > maxP) {
                hardErrors.add(String.format("售价 %.2f 超出合理区间（%s），请核对后再提交",
                        p, isUs ? "$0.10~$200.00" : "¥0.50~¥500.00"));
                basicInfoPassed = false;
            }
        }

        // 3. 温控、工艺、时限与生熟逻辑自洽校验
        boolean processPassed = true;
        String cookingMethod = dto.getCookingMethod() != null ? dto.getCookingMethod().trim() : "";
        String storageTemp = dto.getStorageTemp() != null ? dto.getStorageTemp().trim() : "";
        int shelfLife = dto.getShelfLifeHours() != null ? dto.getShelfLifeHours() : 4;

        if (cookingMethod.isEmpty() || isJunkText(cookingMethod)) {
            hardErrors.add("请填写规范的烹饪工艺或加工分级（如爆炒、蒸煮、凉拌、预包装即食）");
            processPassed = false;
        }
        if (storageTemp.isEmpty() || isJunkText(storageTemp)) {
            hardErrors.add("请填写规范的保存环境温控要求（如保温>60℃、低温冷藏2-6℃、常温避光）");
            processPassed = false;
        }
        boolean isPackagedMethod = cookingMethod.contains("预包装")
                || cookingMethod.contains("即食")
                || cookingMethod.contains("密封")
                || cookingMethod.contains("罐装")
                || cookingMethod.contains("烘烤")
                || cookingMethod.contains("酱料")
                || (dto.getCategory() != null && (dto.getCategory().contains("预制")
                || dto.getCategory().contains("零食")
                || dto.getCategory().contains("酱料")));
        int maxShelf = (isUs || isPackagedMethod) ? 8760 : 48;
        if (shelfLife < 1 || shelfLife > maxShelf) {
            hardErrors.add(String.format("建议存放时限 %d 小时超出合理范围（%s）",
                    shelfLife, maxShelf == 8760 ? "1~8760小时" : "1~48小时"));
            processPassed = false;
        }

        // 4. 配方成分存在性、去重、反凑数与生熟温控冲突校验
        boolean recipePassed = true;
        List<DishCreateDTO.IngredientItem> rawItems = dto.getIngredients() != null ? dto.getIngredients() : Collections.emptyList();
        Map<Long, FoodIngredient> matchedIngredientMap = new LinkedHashMap<>();
        Set<Long> seenIngredientIds = new LinkedHashSet<>();
        boolean hasRawIngredient = false;

        if (rawItems.isEmpty()) {
            hardErrors.add("配方成分列表不能为空，请至少关联有效的食品原料");
            recipePassed = false;
        } else {
            List<Long> reqIds = new ArrayList<>();
            for (DishCreateDTO.IngredientItem item : rawItems) {
                if (item.getIngredientId() == null || item.getIngredientId() <= 0) {
                    hardErrors.add("配方中存在无效的原料 ID");
                    recipePassed = false;
                    continue;
                }
                if (!seenIngredientIds.add(item.getIngredientId())) {
                    hardErrors.add("同一菜品配方内请勿重复选择相同原料（ID=" + item.getIngredientId() + "）");
                    recipePassed = false;
                }
                reqIds.add(item.getIngredientId());
                if (item.getIsRaw() != null && item.getIsRaw() == 1) {
                    hasRawIngredient = true;
                }
            }
            if (!reqIds.isEmpty()) {
                List<FoodIngredient> dbIngredients = ingredientMapper.selectBatchIds(seenIngredientIds);
                if (dbIngredients != null) {
                    for (FoodIngredient fi : dbIngredients) {
                        matchedIngredientMap.put(fi.getId(), fi);
                    }
                }
                for (Long id : seenIngredientIds) {
                    if (!matchedIngredientMap.containsKey(id)) {
                        hardErrors.add("配方中引用的原料不存在（ID=" + id + "），请从成分特征库中选择");
                        recipePassed = false;
                    }
                }
            }

            List<FoodIngredient> validIngredients = new ArrayList<>(matchedIngredientMap.values());
            boolean isLightCategory = isUs || LIGHT_DISH_CATEGORIES.contains(category);
            long substantiveCount = validIngredients.stream()
                    .filter(fi -> fi.getCategory() == null || !NON_SUBSTANTIVE_CATEGORIES.contains(fi.getCategory().trim()))
                    .count();
            long nonAdditiveCount = validIngredients.stream()
                    .filter(fi -> !"食品添加剂".equals(fi.getCategory()) && !"食用盐".equals(fi.getName()))
                    .count();

            if (!isLightCategory) {
                if (validIngredients.size() < 2) {
                    hardErrors.add("现烹菜品配方至少需关联 2 项不重复原料（如主料+辅料/调味），禁止仅选 1 项凑数");
                    recipePassed = false;
                } else if (substantiveCount < 1) {
                    hardErrors.add("现烹菜品配方不能全为调味品或食品添加剂，请至少关联 1 项实质主食材（肉禽/水产/蔬菜/谷物/蛋奶/豆制品等）");
                    recipePassed = false;
                }
            } else if (!validIngredients.isEmpty() && nonAdditiveCount < 1) {
                hardErrors.add("配方不能仅包含纯食品添加剂或食用盐，请至少关联 1 项主体原料");
                recipePassed = false;
            }
        }

        // 生鲜未熟原料 × 温控时限硬性安全校验
        if (hasRawIngredient && !isUs) {
            if (storageTemp.contains("常温") && shelfLife > 4) {
                hardErrors.add("配方含生鲜/未熟原料，在「常温」下存放时限不得超过 4 小时；请改为「低温冷藏2-6℃」或缩短时限");
                processPassed = false;
            } else if (shelfLife > 24) {
                hardErrors.add("含生鲜/未熟原料的现制菜品存放时限不得超过 24 小时");
                processPassed = false;
            }
        }

        // 5. 菜名与配料分级语义一致性核验（支持同义词 + 大类 + 致敏原编码 + 传统菜名豁免）
        boolean semanticPassed = true;
        List<FoodIngredient> validIngredients = new ArrayList<>(matchedIngredientMap.values());
        if (!dishName.isEmpty() && !validIngredients.isEmpty()) {
            String strippedName = stripTraditionalIdioms(dishName).toLowerCase(Locale.ROOT);
            for (RedAnchor anchor : RED_LINE_ANCHORS) {
                String triggered = findTrigger(strippedName, anchor.nameTriggers());
                if (triggered != null && !matchesRedAnchor(validIngredients, anchor)) {
                    hardErrors.add(String.format(
                            "菜名明确包含「%s」（关联 %s），但配方中未选择对应食材或同类成分，可能导致高危致敏/毒素预警漏报，请补齐后再提交",
                            triggered, anchor.label()));
                    semanticPassed = false;
                }
            }
            for (Map.Entry<String, List<String>> entry : SOFT_MAIN_INGREDIENT_CLUSTERS.entrySet()) {
                String triggered = findTrigger(strippedName, entry.getValue());
                if (triggered != null && !matchesAnySynonym(validIngredients, entry.getValue())) {
                    softWarnings.add(String.format(
                            "菜名提及「%s」（%s），但配方中暂未找到对应食材；若非创意命名，建议补齐主料以提升溯源与营养估算准确度",
                            triggered, entry.getKey()));
                }
            }
        }

        // 6. 定量营养 5 字段校验 + 自动估算兜底
        boolean nutritionPassed = true;
        if (hasOutOfRange(dto.getEnergyKcal(), 0, 900)) {
            hardErrors.add("参考热量应在 0~900 kcal/100g 之间");
            nutritionPassed = false;
        }
        if (hasOutOfRange(dto.getProteinG(), 0, 100) || hasOutOfRange(dto.getFatG(), 0, 100) || hasOutOfRange(dto.getSugarG(), 0, 100)) {
            hardErrors.add("蛋白质、脂肪、糖含量均应在 0~100 g/100g 之间");
            nutritionPassed = false;
        }
        if (hasOutOfRange(dto.getSodiumMg(), 0, 15000)) {
            hardErrors.add("参考钠含量应在 0~15000 mg/100g 之间");
            nutritionPassed = false;
        }
        if (dto.getProteinG() != null && dto.getFatG() != null
                && dto.getProteinG().doubleValue() + dto.getFatG().doubleValue() > 105.0) {
            hardErrors.add("每 100g 食物的蛋白质与脂肪含量之和不能超过 100g，请检查录入单位");
            nutritionPassed = false;
        }

        Map<String, Object> estimatedNutrition = estimateNutrition(dto, category, cookingMethod, validIngredients);

        // 7. 致敏原、临床标签与后厨 CCP 红线预检
        Set<String> matchedAllergens = new LinkedHashSet<>();
        Set<String> matchedClinicalTags = new LinkedHashSet<>();
        for (FoodIngredient fi : validIngredients) {
            if (fi.getCommonAllergen() != null && fi.getCommonAllergen() == 1) {
                matchedAllergens.add(fi.getAllergenCode() != null && !fi.getAllergenCode().isBlank()
                        ? fi.getAllergenCode() + " · " + fi.getName()
                        : fi.getName());
            }
            if (fi.getClinicalTags() != null && !fi.getClinicalTags().isBlank()) {
                for (String tag : fi.getClinicalTags().split("[,，、;；\\s]+")) {
                    if (!tag.isBlank()) {
                        matchedClinicalTags.add(tag.trim());
                    }
                }
            }
        }
        List<FoodHazardControlGuide> matchedGuides = matchCcpGuidesPreview(dishName, validIngredients, hasRawIngredient);

        // 8. 信息完整度清单与打分
        boolean manualNutritionProvided = dto.getEnergyKcal() != null || dto.getSodiumMg() != null
                || dto.getProteinG() != null || dto.getFatG() != null || dto.getSugarG() != null;

        List<Map<String, Object>> checklist = new ArrayList<>();
        checklist.add(checkItem("basic", "基础档案规范（名称防乱码 / 档口去重 / 售价合理）",
                basicInfoPassed && stall != null,
                basicInfoPassed && stall != null ? "已通过规范性检验" : "请修正名称、分类、档口或售价问题"));
        checklist.add(checkItem("process", "加工工艺与温控时限自洽",
                processPassed,
                processPassed ? (cookingMethod + " · " + storageTemp + " · " + shelfLife + "h") : "请完善工艺或修正生鲜温控冲突"));
        checklist.add(checkItem("recipe", "配方结构防凑数（原料真实存在 / 无重复 / 含主材）",
                recipePassed,
                recipePassed ? ("已关联 " + validIngredients.size() + " 项有效原料") : "请补齐实质主食材并去除重复原料"));
        checklist.add(checkItem("semantic", "菜名与配方语义一致（致敏原与毒素零漏填）",
                semanticPassed,
                semanticPassed
                        ? (softWarnings.isEmpty() ? "未发现致敏原或核心主材矛盾" : "红线通过，有 " + softWarnings.size() + " 条主材提醒")
                        : "存在高危致敏原或核心食材漏填"));
        checklist.add(checkItem("nutrition", "定量营养 5 字段齐备（支持个人控钠/控糖预警）",
                nutritionPassed,
                !nutritionPassed ? "营养数值超出物理合理区间"
                        : (manualNutritionProvided ? "已填实测值，缺项自动估算补齐" : "留空字段将按配方与分类自动估算补齐")));

        int score = 0;
        if (basicInfoPassed && stall != null) score += 25;
        if (processPassed) score += 20;
        if (recipePassed) score += 25;
        if (semanticPassed) score += (softWarnings.isEmpty() ? 15 : 10);
        if (nutritionPassed) score += (manualNutritionProvided ? 15 : 12);

        boolean isStaff = "STALL_STAFF".equalsIgnoreCase(UserContext.getCurrentUserRole());
        int targetStatus = isStaff ? 2 : 1;
        String targetLabel;
        if (editingDishId != null) {
            targetLabel = isStaff
                    ? "商户修改配方/档案后将进入「待监管审核」，经管理员复核通过后恢复在售"
                    : "监管管理员在线编辑核验通过后立即保存生效";
        } else {
            targetLabel = isStaff
                    ? "商户提交将进入「待监管审核」，经管理员核验后正式上架"
                    : "监管管理员录入核验通过后将直接上架在售";
        }

        return DishValidationResultVO.builder()
                .valid(hardErrors.isEmpty())
                .hardErrors(hardErrors)
                .softWarnings(softWarnings)
                .completenessScore(score)
                .checklist(checklist)
                .estimatedNutrition(estimatedNutrition)
                .matchedAllergens(new ArrayList<>(matchedAllergens))
                .matchedClinicalTags(new ArrayList<>(matchedClinicalTags))
                .matchedCcpGuides(matchedGuides)
                .targetStatusOnSave(targetStatus)
                .targetStatusLabel(targetLabel)
                .build();
    }

    public void applyValidatedNutrition(FoodDish dish, DishValidationResultVO validation) {
        if (dish == null || validation == null || validation.getEstimatedNutrition() == null) {
            return;
        }
        Map<String, Object> n = validation.getEstimatedNutrition();
        dish.setEnergyKcal(toDecimal(n.get("energyKcal")));
        dish.setProteinG(toDecimal(n.get("proteinG")));
        dish.setFatG(toDecimal(n.get("fatG")));
        dish.setSodiumMg(toDecimal(n.get("sodiumMg")));
        dish.setSugarG(toDecimal(n.get("sugarG")));
    }

    private Map<String, Object> estimateNutrition(
            DishCreateDTO dto,
            String category,
            String cookingMethod,
            List<FoodIngredient> ingredients) {
        double[] base = CATEGORY_NUTRITION_BASELINE.getOrDefault(category, new double[]{140.0, 8.0, 6.5, 450.0, 3.0});
        double kcal = base[0];
        double protein = base[1];
        double fat = base[2];
        double sodium = base[3];
        double sugar = base[4];

        String method = cookingMethod != null ? cookingMethod : "";
        if (method.contains("油炸") || method.contains("干煸") || method.contains("酥")) {
            fat += 5.5;
            kcal += 52.0;
        } else if (method.contains("蒸") || method.contains("水煮") || method.contains("白灼") || method.contains("清炖")) {
            fat = Math.max(0.8, fat - 2.8);
            kcal = Math.max(25.0, kcal - 28.0);
        } else if (method.contains("红烧") || method.contains("酱") || method.contains("卤") || method.contains("腌")) {
            sodium += 210.0;
            sugar += 2.2;
        }

        int meatOrAquatic = 0;
        int highSodiumHits = 0;
        int highSugarHits = 0;
        int highFatHits = 0;
        for (FoodIngredient fi : ingredients) {
            String cat = fi.getCategory() != null ? fi.getCategory() : "";
            String tags = fi.getClinicalTags() != null ? fi.getClinicalTags() : "";
            String name = fi.getName() != null ? fi.getName() : "";

            if (cat.contains("肉禽") || cat.contains("水产") || cat.contains("蛋") || cat.contains("豆")) {
                meatOrAquatic++;
            }
            if (tags.contains("高钠") || name.contains("盐") || name.contains("酱油") || name.contains("生抽")
                    || name.contains("豆瓣") || name.contains("咸") || name.contains("腊") || name.contains("亚硝酸")) {
                highSodiumHits++;
            }
            if ("HIGH".equalsIgnoreCase(fi.getGlycemicIndex()) || tags.contains("高糖")
                    || name.contains("砂糖") || name.contains("白糖") || name.contains("冰糖") || name.contains("蜂蜜") || name.contains("糖浆")) {
                highSugarHits++;
            }
            if (tags.contains("高脂") || name.contains("油") || name.contains("奶油") || name.contains("芝士") || name.contains("五花")) {
                highFatHits++;
            }
        }

        if (meatOrAquatic > 0) {
            protein = Math.min(32.0, protein + meatOrAquatic * 3.2);
            fat = Math.min(28.0, fat + meatOrAquatic * 1.4);
        }
        if (highSodiumHits > 0) {
            sodium = Math.min(2200.0, sodium + highSodiumHits * 165.0);
        }
        if (highSugarHits > 0) {
            sugar = Math.min(35.0, sugar + highSugarHits * 4.5);
        }
        if (highFatHits > 0) {
            fat = Math.min(35.0, fat + highFatHits * 2.6);
        }
        // 热量与宏量营养保持物理一致性
        double minMacroKcal = protein * 4.0 + fat * 9.0 + sugar * 4.0;
        kcal = Math.max(kcal, minMacroKcal + 15.0);

        boolean anyEstimated = dto.getEnergyKcal() == null || dto.getProteinG() == null
                || dto.getFatG() == null || dto.getSodiumMg() == null || dto.getSugarG() == null;

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("energyKcal", dto.getEnergyKcal() != null ? scale1(dto.getEnergyKcal()) : round1(kcal));
        out.put("proteinG", dto.getProteinG() != null ? scale1(dto.getProteinG()) : round1(protein));
        out.put("fatG", dto.getFatG() != null ? scale1(dto.getFatG()) : round1(fat));
        out.put("sodiumMg", dto.getSodiumMg() != null ? scale1(dto.getSodiumMg()) : round1(sodium));
        out.put("sugarG", dto.getSugarG() != null ? scale1(dto.getSugarG()) : round1(sugar));
        out.put("autoEstimated", anyEstimated);
        return out;
    }

    private List<FoodHazardControlGuide> matchCcpGuidesPreview(
            String dishName,
            List<FoodIngredient> ingredients,
            boolean hasRaw) {
        if (guideMapper == null) {
            return Collections.emptyList();
        }
        StringBuilder sb = new StringBuilder();
        if (dishName != null) sb.append(dishName).append(' ');
        for (FoodIngredient fi : ingredients) {
            if (fi.getName() != null) sb.append(fi.getName()).append(' ');
            if (fi.getClinicalTags() != null) sb.append(fi.getClinicalTags()).append(' ');
        }
        if (hasRaw) sb.append("生食 冷链 生鲜 ");
        String combined = sb.toString().toLowerCase(Locale.ROOT).trim();
        if (combined.isEmpty()) {
            return Collections.emptyList();
        }
        List<FoodHazardControlGuide> all;
        try {
            all = guideMapper.selectList(null);
        } catch (Exception e) {
            return Collections.emptyList();
        }
        if (all == null || all.isEmpty()) {
            return Collections.emptyList();
        }
        List<FoodHazardControlGuide> hits = new ArrayList<>();
        for (FoodHazardControlGuide g : all) {
            if (g.getTriggerKeywords() == null || g.getTriggerKeywords().isBlank()) continue;
            String[] tokens = g.getTriggerKeywords().split("[、,，/;；()（）\\s]+");
            boolean matched = false;
            for (String t : tokens) {
                String clean = t.trim().toLowerCase(Locale.ROOT);
                if (clean.length() >= 2 && combined.contains(clean)) {
                    matched = true;
                    break;
                }
            }
            if (matched) {
                hits.add(g);
            }
        }
        hits.sort(Comparator.comparingInt(g -> "CRITICAL".equalsIgnoreCase(g.getSeverity()) ? 0
                : ("HIGH".equalsIgnoreCase(g.getSeverity()) ? 1 : 2)));
        return hits.size() > 4 ? hits.subList(0, 4) : hits;
    }

    private boolean isJunkText(String raw) {
        if (raw == null || raw.isBlank()) return true;
        String trimmed = raw.trim();
        String lower = trimmed.toLowerCase(Locale.ROOT);
        if (PURE_NUM_OR_PUNCT.matcher(trimmed).matches()) return true;
        if (REPEATED_SINGLE_CHAR.matcher(lower).matches()) return true;
        if (KEYBOARD_MASH.matcher(lower).find()) return true;
        if (PLACEHOLDER_WORDS.contains(lower)) return true;
        // 含前缀测试/占位词（如 "test123", "测试01"）
        return lower.matches("^(test|demo|测试|随便|乱填|占位)[\\d_\\-]*$");
    }

    private String stripTraditionalIdioms(String dishName) {
        String out = dishName;
        for (String idiom : TRADITIONAL_NAME_EXEMPTIONS) {
            out = out.replace(idiom, " ");
        }
        return out;
    }

    private String findTrigger(String strippedLowerName, List<String> triggers) {
        for (String trig : triggers) {
            if (strippedLowerName.contains(trig.toLowerCase(Locale.ROOT))) {
                return trig;
            }
        }
        return null;
    }

    private boolean matchesRedAnchor(List<FoodIngredient> ingredients, RedAnchor anchor) {
        for (FoodIngredient fi : ingredients) {
            String cat = fi.getCategory() != null ? fi.getCategory().trim() : "";
            String code = fi.getAllergenCode() != null ? fi.getAllergenCode().trim().toUpperCase(Locale.ROOT) : "";
            if (!cat.isEmpty() && anchor.acceptedCategories().contains(cat)) {
                return true;
            }
            if (!code.isEmpty() && anchor.acceptedAllergenCodes().contains(code)) {
                return true;
            }
            String text = ((fi.getName() != null ? fi.getName() : "") + " "
                    + (fi.getClinicalTags() != null ? fi.getClinicalTags() : "")).toLowerCase(Locale.ROOT);
            for (String kw : anchor.ingredientKeywords()) {
                if (text.contains(kw.toLowerCase(Locale.ROOT))) {
                    return true;
                }
            }
        }
        return matchesAnySynonym(ingredients, anchor.ingredientKeywords());
    }

    private boolean matchesAnySynonym(List<FoodIngredient> ingredients, List<String> keywords) {
        Set<String> expanded = new LinkedHashSet<>();
        for (String kw : keywords) {
            String l = kw.toLowerCase(Locale.ROOT);
            expanded.add(l);
            for (Set<String> cluster : synonymClusters) {
                if (cluster.contains(l)) {
                    expanded.addAll(cluster);
                }
            }
        }
        for (FoodIngredient fi : ingredients) {
            String name = fi.getName() != null ? fi.getName().toLowerCase(Locale.ROOT) : "";
            for (String candidate : expanded) {
                if (candidate.length() >= 2 && name.contains(candidate)) {
                    return true;
                }
            }
        }
        return false;
    }

    private List<Set<String>> loadSynonymClusters() {
        List<Set<String>> result = new ArrayList<>();
        try {
            ClassPathResource res = new ClassPathResource("search/food_synonyms.json");
            if (!res.exists()) return result;
            try (InputStream is = res.getInputStream()) {
                ObjectMapper mapper = new ObjectMapper();
                Map<String, Object> root = mapper.readValue(is, new TypeReference<>() {});
                Object groupsObj = root.containsKey("groups") ? root.get("groups") : root.get("synonymGroups");
                if (groupsObj instanceof List<?> groups) {
                    for (Object g : groups) {
                        if (g instanceof List<?> terms) {
                            Set<String> cluster = new LinkedHashSet<>();
                            for (Object t : terms) {
                                if (t != null && !t.toString().isBlank()) {
                                    cluster.add(t.toString().trim().toLowerCase(Locale.ROOT));
                                }
                            }
                            if (!cluster.isEmpty()) result.add(cluster);
                        }
                    }
                }
            }
        } catch (Exception e) {
            log.debug("加载同义词词典跳过: {}", e.getMessage());
        }
        return result;
    }

    private boolean hasOutOfRange(BigDecimal val, double min, double max) {
        if (val == null) return false;
        double d = val.doubleValue();
        return d < min || d > max;
    }

    private Map<String, Object> checkItem(String key, String label, boolean passed, String detail) {
        Map<String, Object> m = new HashMap<>();
        m.put("key", key);
        m.put("label", label);
        m.put("passed", passed);
        m.put("detail", detail);
        return m;
    }

    private DishValidationResultVO buildEmptyFailure(List<String> hardErrors) {
        return DishValidationResultVO.builder()
                .valid(false)
                .hardErrors(hardErrors)
                .softWarnings(Collections.emptyList())
                .completenessScore(0)
                .checklist(Collections.emptyList())
                .estimatedNutrition(Collections.emptyMap())
                .matchedAllergens(Collections.emptyList())
                .matchedClinicalTags(Collections.emptyList())
                .matchedCcpGuides(Collections.emptyList())
                .targetStatusOnSave(1)
                .targetStatusLabel("")
                .build();
    }

    private BigDecimal toDecimal(Object obj) {
        if (obj instanceof BigDecimal bd) return bd;
        if (obj instanceof Number n) return BigDecimal.valueOf(n.doubleValue()).setScale(1, RoundingMode.HALF_UP);
        return BigDecimal.ZERO;
    }

    private double round1(double v) {
        return Math.round(v * 10.0) / 10.0;
    }

    private double scale1(BigDecimal bd) {
        return bd.setScale(1, RoundingMode.HALF_UP).doubleValue();
    }

    private String normalizeDomain(String dataDomain) {
        if (dataDomain == null || dataDomain.isBlank()) return null;
        String up = dataDomain.trim().toUpperCase(Locale.ROOT);
        return ("CN".equals(up) || "US".equals(up)) ? up : null;
    }
}
