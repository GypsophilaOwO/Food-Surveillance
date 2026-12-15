package com.campus.foodsurveillance.service;

import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.dto.DishCreateDTO;
import com.campus.foodsurveillance.dto.OcrIngredientMatchDTO;
import com.campus.foodsurveillance.mapper.CanteenStallMapper;
import com.campus.foodsurveillance.mapper.FoodIngredientMapper;
import com.campus.foodsurveillance.model.CanteenStall;
import com.campus.foodsurveillance.model.FoodDish;
import com.campus.foodsurveillance.model.FoodIngredient;
import com.campus.foodsurveillance.search.SmartSearchService;
import com.campus.foodsurveillance.vo.DishValidationResultVO;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.extern.slf4j.Slf4j;
import org.springframework.core.io.ClassPathResource;
import org.springframework.lang.Nullable;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

import java.io.InputStream;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.Charset;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 菜品多通道智能入库服务：
 * 1. OCR 配料表识图 -> 自动对齐 222 项成分特征库 + 归一化营养成分表
 * 2. CSV 批量导菜（UTF-8 / GBK 自动识别 + 模板生成 + 逐行统一走 DishQualityValidator 防瞎填质检）
 */
@Slf4j
@Service
public class DishImportService {

    private static final int MAX_CSV_ROWS = 100;
    private static final Pattern E_NUM_PATTERN = Pattern.compile("(?i)\\b(?:E|INS)[-\\s]?(\\d{3,4}[a-z]?)\\b");
    private static final Pattern PAREN_SUFFIX = Pattern.compile("[（(][^）)]*[）)]");
    private static final Pattern LEADING_LABEL = Pattern.compile("^(配料表?|原料|主要成分|成分|含|添加剂)[:：\\s]+");

    private final CanteenStallMapper stallMapper;
    private final FoodIngredientMapper ingredientMapper;
    private final DishQualityValidator dishQualityValidator;
    private final FoodDishService foodDishService;
    private final SmartSearchService smartSearchService;
    private final List<Set<String>> synonymClusters;

    public DishImportService(
            CanteenStallMapper stallMapper,
            FoodIngredientMapper ingredientMapper,
            DishQualityValidator dishQualityValidator,
            FoodDishService foodDishService,
            @Nullable SmartSearchService smartSearchService) {
        this.stallMapper = stallMapper;
        this.ingredientMapper = ingredientMapper;
        this.dishQualityValidator = dishQualityValidator;
        this.foodDishService = foodDishService;
        this.smartSearchService = smartSearchService;
        this.synonymClusters = loadSynonymClusters();
    }

    /**
     * 将 OCR 识别出的配料关键词与营养表对齐到系统成分特征库，生成预填建菜草稿
     */
    public Map<String, Object> matchIngredientsFromOcr(OcrIngredientMatchDTO dto) {
        List<FoodIngredient> allIngredients = safeListIngredients();
        List<String> inputNames = dto != null && dto.getIngredientNames() != null
                ? dto.getIngredientNames()
                : Collections.emptyList();

        List<Map<String, Object>> matchedList = new ArrayList<>();
        List<String> unmatchedList = new ArrayList<>();
        Set<Long> seenIds = new LinkedHashSet<>();

        int rank = 0;
        for (String rawTerm : inputNames) {
            String cleaned = cleanIngredientTerm(rawTerm);
            if (cleaned.length() < 1) {
                continue;
            }
            MatchHit hit = matchSingleIngredient(cleaned, allIngredients);
            if (hit != null) {
                if (seenIds.add(hit.ingredient().getId())) {
                    FoodIngredient ing = hit.ingredient();
                    boolean isSeasoning = "调味品与油脂".equals(ing.getCategory()) || "食品添加剂".equals(ing.getCategory());
                    String prop = rank == 0 && !isSeasoning
                            ? "主料(45%)"
                            : (isSeasoning ? "添加/调味(3%)" : "配料(20%)");
                    Map<String, Object> item = new LinkedHashMap<>();
                    item.put("inputName", rawTerm.trim());
                    item.put("ingredientId", ing.getId());
                    item.put("ingredientName", ing.getName());
                    item.put("category", ing.getCategory());
                    item.put("additiveENumber", ing.getAdditiveENumber());
                    item.put("commonAllergen", ing.getCommonAllergen());
                    item.put("clinicalTags", ing.getClinicalTags());
                    item.put("proportion", prop);
                    item.put("dosageMg", isSeasoning ? 15 : 80);
                    item.put("isRaw", 0);
                    item.put("matchReason", hit.reason());
                    matchedList.add(item);
                    rank++;
                }
            } else if (!unmatchedList.contains(cleaned)) {
                unmatchedList.add(cleaned);
            }
        }

        String rawText = dto != null && dto.getExtractedText() != null ? dto.getExtractedText() : "";
        String suggestedName = inferProductName(dto != null ? dto.getDishName() : null, rawText);
        String suggestedCategory = inferCategory(suggestedName + " " + rawText, matchedList);
        String suggestedTemp = inferStorageTemp(rawText, suggestedCategory);
        Map<String, Object> normalizedNutrition = normalizeOcrNutrition(dto != null ? dto.getExtractedNutrition() : null);

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("matchedCount", matchedList.size());
        out.put("unmatchedCount", unmatchedList.size());
        out.put("matched", matchedList);
        out.put("unmatched", unmatchedList);
        out.put("suggestedDishName", suggestedName);
        out.put("suggestedCategory", suggestedCategory);
        out.put("suggestedCookingMethod", "预包装即食");
        out.put("suggestedStorageTemp", suggestedTemp);
        out.put("suggestedShelfLifeHours", suggestedTemp.contains("冷藏") ? 24 : 720);
        out.put("extractedNutrition", normalizedNutrition);
        return out;
    }

    /**
     * 生成 UTF-8 BOM 标准 CSV 批量导菜模板（Excel 直接打开无中文乱码）
     */
    public byte[] generateCsvTemplate() {
        StringBuilder sb = new StringBuilder();
        sb.append('\uFEFF');
        sb.append("菜品名称,所属档口名或ID,菜品分类,烹饪工艺,保存温控,存放时限(小时),售价,配方原料(分号分隔，生鲜加:生鲜),热量kcal(选填),蛋白质g(选填),脂肪g(选填),钠mg(选填),糖g(选填)\r\n");
        sb.append("番茄滑蛋时蔬,川湘家常热炒档,热炒,爆炒,保温>60℃,4,12.00,番茄;鸡蛋;食用盐,135,8.2,7.4,480,3.1\r\n");
        sb.append("低温轻食鲜虾时蔬沙拉,轻食沙拉与风味工坊,凉拌菜,凉拌,低温冷藏2-6℃,3,18.00,海虾:生鲜;生菜:生鲜;食用盐,,,,,\r\n");
        return sb.toString().getBytes(StandardCharsets.UTF_8);
    }

    /**
     * 解析上传 CSV 文件，逐行对齐档口与原料并统一经过 DishQualityValidator 防瞎填质检（仅预检不写库）
     */
    public Map<String, Object> previewCsvImport(MultipartFile file) {
        if (file == null || file.isEmpty()) {
            throw new IllegalArgumentException("请上传非空的 CSV 批量导入文件");
        }
        String filename = file.getOriginalFilename() != null ? file.getOriginalFilename().toLowerCase(Locale.ROOT) : "";
        if (!filename.isEmpty() && !filename.endsWith(".csv") && !filename.endsWith(".txt")) {
            throw new IllegalArgumentException("仅支持 .csv 格式文件，请先下载标准 CSV 模板填写后上传");
        }

        String text;
        try {
            text = decodeCsvBytes(file.getBytes());
        } catch (Exception e) {
            throw new IllegalArgumentException("读取 CSV 文件失败: " + e.getMessage());
        }

        List<List<String>> rawRows = parseCsv(text);
        if (rawRows.size() < 2) {
            throw new IllegalArgumentException("CSV 文件缺少数据行（第 1 行为表头，请从第 2 行起填写菜品数据）");
        }

        List<CanteenStall> allStalls = stallMapper.selectList(null);
        if (allStalls == null) allStalls = Collections.emptyList();
        List<FoodIngredient> allIngredients = safeListIngredients();

        boolean isStaff = "STALL_STAFF".equalsIgnoreCase(UserContext.getCurrentUserRole());
        Long boundStallId = UserContext.getCurrentStallId();
        int targetStatus = isStaff ? 2 : 1;
        String targetStatusLabel = isStaff
                ? "商户批量导入将进入「待监管审核」，经管理员批准后正式上架"
                : "监管管理员批量导入通过行将直接上架在售";

        List<Map<String, Object>> previewRows = new ArrayList<>();
        Set<String> seenInFile = new HashSet<>();
        int validCount = 0;
        int invalidCount = 0;
        int warningCount = 0;
        int dataRowCount = 0;

        for (int i = 1; i < rawRows.size(); i++) {
            List<String> cols = rawRows.get(i);
            boolean allBlank = cols.stream().allMatch(c -> c == null || c.trim().isEmpty());
            if (allBlank) {
                continue;
            }
            String firstCell = cols.get(0).trim();
            if (firstCell.startsWith("#")) {
                continue;
            }
            dataRowCount++;
            if (dataRowCount > MAX_CSV_ROWS) {
                throw new IllegalArgumentException("单次 CSV 批量导入最多支持 " + MAX_CSV_ROWS + " 道菜品，请分批上传");
            }

            int excelRowNo = i + 1;
            String dishName = cell(cols, 0);
            String stallSpec = cell(cols, 1);
            String category = cell(cols, 2);
            String cookingMethod = cell(cols, 3);
            String storageTemp = cell(cols, 4);
            String shelfStr = cell(cols, 5);
            String priceStr = cell(cols, 6);
            String recipeSpec = cell(cols, 7);

            List<String> extraErrors = new ArrayList<>();
            List<String> extraWarnings = new ArrayList<>();

            // 1. 解析所属档口（商户留空默认绑定本人档口；填其他档口则拦截）
            CanteenStall matchedStall = resolveStall(stallSpec, allStalls, isStaff ? boundStallId : null);
            if (matchedStall == null) {
                extraErrors.add(stallSpec.isEmpty()
                        ? "所属档口不能为空"
                        : "未在纳管档案中找到档口「" + stallSpec + "」");
            } else if (isStaff && !UserContext.canManageStall(matchedStall.getId())) {
                extraErrors.add("商户账号仅可向本人所属档口导入菜品，无权导入至「" + matchedStall.getStallName() + "」");
            }

            // 2. 数值列格式校验
            Integer shelfLife = parseOptionalInt(shelfStr, 4, "存放时限", extraErrors);
            BigDecimal price = parseOptionalDecimal(priceStr, new BigDecimal("12.00"), "售价", extraErrors);
            BigDecimal energyKcal = parseOptionalDecimal(cell(cols, 8), null, "热量", extraErrors);
            BigDecimal proteinG = parseOptionalDecimal(cell(cols, 9), null, "蛋白质", extraErrors);
            BigDecimal fatG = parseOptionalDecimal(cell(cols, 10), null, "脂肪", extraErrors);
            BigDecimal sodiumMg = parseOptionalDecimal(cell(cols, 11), null, "钠", extraErrors);
            BigDecimal sugarG = parseOptionalDecimal(cell(cols, 12), null, "糖", extraErrors);

            // 3. 解析并智能匹配配方原料（支持俗称/E编码 + :生鲜 标记）
            List<DishCreateDTO.IngredientItem> dtoIngredients = new ArrayList<>();
            List<Map<String, Object>> resolvedIngredientLabels = new ArrayList<>();
            List<String> unmatchedIngredients = new ArrayList<>();
            Set<Long> seenIngIds = new LinkedHashSet<>();

            if (recipeSpec.isEmpty()) {
                extraErrors.add("配方原料列不能为空（多个原料请用分号 ; 分隔）");
            } else {
                String[] parts = recipeSpec.split("[;；、|]+");
                int idx = 0;
                for (String rawPart : parts) {
                    String part = rawPart.trim();
                    if (part.isEmpty()) continue;
                    boolean isRaw = false;
                    if (part.endsWith(":生鲜") || part.endsWith("：生鲜") || part.endsWith("(生鲜)") || part.endsWith("（生鲜）")) {
                        isRaw = true;
                        part = part.replaceAll("[:：]生鲜$|[（(]生鲜[）)]$", "").trim();
                    }
                    String cleaned = cleanIngredientTerm(part);
                    MatchHit hit = matchSingleIngredient(cleaned, allIngredients);
                    if (hit != null) {
                        FoodIngredient ing = hit.ingredient();
                        if (seenIngIds.add(ing.getId())) {
                            boolean isSeasoning = "调味品与油脂".equals(ing.getCategory()) || "食品添加剂".equals(ing.getCategory());
                            DishCreateDTO.IngredientItem item = new DishCreateDTO.IngredientItem();
                            item.setIngredientId(ing.getId());
                            item.setProportion(idx == 0 && !isSeasoning ? "主料(50%)" : (isSeasoning ? "调味(5%)" : "辅料(25%)"));
                            item.setDosageMg(BigDecimal.valueOf(isSeasoning ? 15 : 100));
                            item.setIsRaw(isRaw ? 1 : 0);
                            dtoIngredients.add(item);

                            Map<String, Object> labelObj = new LinkedHashMap<>();
                            labelObj.put("ingredientId", ing.getId());
                            labelObj.put("name", ing.getName());
                            labelObj.put("isRaw", isRaw ? 1 : 0);
                            labelObj.put("inputName", part);
                            resolvedIngredientLabels.add(labelObj);
                            idx++;
                        }
                    } else {
                        unmatchedIngredients.add(part);
                    }
                }
            }

            if (!unmatchedIngredients.isEmpty()) {
                extraWarnings.add("存在成分库未收录的原料词：" + String.join("、", unmatchedIngredients)
                        + "（已跳过，如需纳入请在成分特征库补录后编辑该菜品）");
            }

            // 4. 文件内重名校验
            if (matchedStall != null && !dishName.isEmpty()) {
                String dedupKey = matchedStall.getId() + "::" + dishName.toLowerCase(Locale.ROOT);
                if (!seenInFile.add(dedupKey)) {
                    extraErrors.add("当前 CSV 文件内同一档口存在重复菜名「" + dishName + "」");
                }
            }

            // 5. 组装 DishCreateDTO 并统一走 DishQualityValidator 防瞎填质检
            DishCreateDTO dto = new DishCreateDTO();
            dto.setStallId(matchedStall != null ? matchedStall.getId() : null);
            dto.setDishName(dishName);
            dto.setCategory(category.isEmpty() ? "热炒" : category);
            dto.setCookingMethod(cookingMethod.isEmpty() ? "爆炒" : cookingMethod);
            dto.setStorageTemp(storageTemp.isEmpty() ? "保温>60℃" : storageTemp);
            dto.setShelfLifeHours(shelfLife);
            dto.setPrice(price);
            dto.setDataDomain(matchedStall != null && matchedStall.getDataDomain() != null ? matchedStall.getDataDomain() : "CN");
            dto.setEnergyKcal(energyKcal);
            dto.setProteinG(proteinG);
            dto.setFatG(fatG);
            dto.setSodiumMg(sodiumMg);
            dto.setSugarG(sugarG);
            dto.setIngredients(dtoIngredients);

            DishValidationResultVO val = dishQualityValidator.validateAndEstimate(dto, null);
            List<String> mergedErrors = new ArrayList<>(extraErrors);
            for (String e : val.getHardErrors()) {
                if (!mergedErrors.contains(e)) mergedErrors.add(e);
            }
            List<String> mergedWarnings = new ArrayList<>(extraWarnings);
            for (String w : val.getSoftWarnings()) {
                if (!mergedWarnings.contains(w)) mergedWarnings.add(w);
            }

            boolean rowValid = mergedErrors.isEmpty();
            if (rowValid) {
                validCount++;
                if (!mergedWarnings.isEmpty()) warningCount++;
            } else {
                invalidCount++;
            }

            Map<String, Object> rowOut = new LinkedHashMap<>();
            rowOut.put("rowNumber", excelRowNo);
            rowOut.put("dishName", dishName);
            rowOut.put("stallId", matchedStall != null ? matchedStall.getId() : null);
            rowOut.put("stallName", matchedStall != null ? matchedStall.getStallName() : stallSpec);
            rowOut.put("dataDomain", dto.getDataDomain());
            rowOut.put("category", dto.getCategory());
            rowOut.put("cookingMethod", dto.getCookingMethod());
            rowOut.put("storageTemp", dto.getStorageTemp());
            rowOut.put("price", dto.getPrice());
            rowOut.put("resolvedIngredients", resolvedIngredientLabels);
            rowOut.put("unmatchedIngredients", unmatchedIngredients);
            rowOut.put("valid", rowValid);
            rowOut.put("hardErrors", mergedErrors);
            rowOut.put("softWarnings", mergedWarnings);
            rowOut.put("completenessScore", rowValid ? val.getCompletenessScore() : Math.min(val.getCompletenessScore(), 60));
            rowOut.put("estimatedNutrition", val.getEstimatedNutrition());
            rowOut.put("dto", rowValid ? dto : null);
            previewRows.add(rowOut);
        }

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("totalRows", previewRows.size());
        result.put("validRows", validCount);
        result.put("invalidRows", invalidCount);
        result.put("warningRows", warningCount);
        result.put("targetStatusOnSave", targetStatus);
        result.put("targetStatusLabel", targetStatusLabel);
        result.put("rows", previewRows);
        return result;
    }

    /**
     * 提交预检通过的 CSV 菜品批次（逐条经由 FoodDishService.createDishWithIngredients 原子入库）
     */
    public Map<String, Object> commitCsvImport(List<DishCreateDTO> items) {
        if (items == null || items.isEmpty()) {
            throw new IllegalArgumentException("没有可导入的有效菜品记录");
        }
        if (items.size() > MAX_CSV_ROWS) {
            throw new IllegalArgumentException("单次最多批量导入 " + MAX_CSV_ROWS + " 道菜品");
        }

        List<FoodDish> createdDishes = new ArrayList<>();
        List<Map<String, Object>> errors = new ArrayList<>();

        for (int i = 0; i < items.size(); i++) {
            DishCreateDTO dto = items.get(i);
            String label = dto != null && dto.getDishName() != null ? dto.getDishName() : ("第" + (i + 1) + "条");
            try {
                if (dto == null || dto.getStallId() == null) {
                    throw new IllegalArgumentException("所属档口ID不能为空");
                }
                if (!UserContext.canManageStall(dto.getStallId())) {
                    throw new IllegalArgumentException("商户账号无权导入其他档口的菜品");
                }
                FoodDish saved = foodDishService.createDishWithIngredients(dto);
                createdDishes.add(saved);
            } catch (Exception ex) {
                Map<String, Object> err = new LinkedHashMap<>();
                err.put("index", i + 1);
                err.put("dishName", label);
                err.put("reason", ex.getMessage());
                errors.add(err);
            }
        }

        boolean isStaff = "STALL_STAFF".equalsIgnoreCase(UserContext.getCurrentUserRole());
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("totalRequested", items.size());
        out.put("successCount", createdDishes.size());
        out.put("failedCount", errors.size());
        out.put("targetStatusOnSave", isStaff ? 2 : 1);
        out.put("createdDishes", createdDishes);
        out.put("errors", errors);
        log.info("CSV批量导菜完成: requested={}, success={}, failed={}, role={}",
                items.size(), createdDishes.size(), errors.size(), UserContext.getCurrentUserRole());
        return out;
    }

    private record MatchHit(FoodIngredient ingredient, String reason) {}

    private MatchHit matchSingleIngredient(String cleaned, List<FoodIngredient> allIngredients) {
        if (cleaned == null || cleaned.isBlank() || allIngredients.isEmpty()) {
            return null;
        }
        String lower = cleaned.toLowerCase(Locale.ROOT);

        // 1. 精确名称或精确 E 编码匹配
        String eCode = extractENumber(cleaned);
        for (FoodIngredient fi : allIngredients) {
            String fiName = fi.getName() != null ? fi.getName().trim().toLowerCase(Locale.ROOT) : "";
            if (fiName.equals(lower)) {
                return new MatchHit(fi, "精确名称匹配");
            }
            if (eCode != null && fi.getAdditiveENumber() != null) {
                String fiE = fi.getAdditiveENumber().replaceAll("[^a-zA-Z0-9]", "").toUpperCase(Locale.ROOT);
                if (fiE.equals(eCode)) {
                    return new MatchHit(fi, "国际编码 " + eCode + " 精准匹配");
                }
            }
        }

        // 2. 斜杠多别名片段精确匹配（如库内叫 "酱油/生抽"、"柠檬/青柠"）
        for (FoodIngredient fi : allIngredients) {
            if (fi.getName() == null) continue;
            for (String seg : fi.getName().split("[/、,，()（）]+")) {
                if (seg.trim().equalsIgnoreCase(cleaned)) {
                    return new MatchHit(fi, "别名精准匹配");
                }
            }
        }

        // 3. 同义词簇等价匹配（复用 food_synonyms.json）
        Set<String> expanded = new LinkedHashSet<>();
        expanded.add(lower);
        for (Set<String> cluster : synonymClusters) {
            if (cluster.contains(lower)) {
                expanded.addAll(cluster);
            }
        }
        if (expanded.size() > 1) {
            for (FoodIngredient fi : allIngredients) {
                String fiName = fi.getName() != null ? fi.getName().toLowerCase(Locale.ROOT) : "";
                for (String syn : expanded) {
                    if (syn.length() >= 2 && (fiName.equals(syn) || fiName.contains(syn))) {
                        return new MatchHit(fi, "同义词/俗称自动对齐");
                    }
                }
            }
        }

        // 4. 包含匹配（优先最短名称，避免把“盐”错配成奇怪长词）
        if (cleaned.length() >= 2) {
            FoodIngredient bestSub = null;
            int bestLen = Integer.MAX_VALUE;
            for (FoodIngredient fi : allIngredients) {
                if (fi.getName() == null) continue;
                String fiName = fi.getName().toLowerCase(Locale.ROOT);
                if ((fiName.contains(lower) || lower.contains(fiName)) && fiName.length() >= 2) {
                    int diff = Math.abs(fiName.length() - lower.length());
                    if (diff < bestLen) {
                        bestLen = diff;
                        bestSub = fi;
                    }
                }
            }
            if (bestSub != null) {
                return new MatchHit(bestSub, "词根包含匹配");
            }
        }

        // 5. SmartSearchService 拼音/跨语种/模糊兜底
        if (smartSearchService != null && cleaned.length() >= 2) {
            List<Long> ids = smartSearchService.matchIngredientIds(cleaned);
            if (ids != null && !ids.isEmpty()) {
                Long firstId = ids.get(0);
                for (FoodIngredient fi : allIngredients) {
                    if (firstId.equals(fi.getId())) {
                        return new MatchHit(fi, "智能搜索引擎对齐");
                    }
                }
            }
        }
        return null;
    }

    private CanteenStall resolveStall(String stallSpec, List<CanteenStall> stalls, @Nullable Long defaultStallId) {
        String trimmed = stallSpec != null ? stallSpec.trim() : "";
        if (trimmed.isEmpty()) {
            if (defaultStallId != null) {
                return stalls.stream().filter(s -> defaultStallId.equals(s.getId())).findFirst().orElse(null);
            }
            return null;
        }
        if (trimmed.matches("^\\d+$")) {
            long id = Long.parseLong(trimmed);
            return stalls.stream().filter(s -> s.getId() != null && s.getId() == id).findFirst().orElse(null);
        }
        String lower = trimmed.toLowerCase(Locale.ROOT);
        for (CanteenStall s : stalls) {
            if (s.getStallName() != null && s.getStallName().trim().equalsIgnoreCase(trimmed)) {
                return s;
            }
        }
        for (CanteenStall s : stalls) {
            if (s.getStallName() != null && s.getStallName().toLowerCase(Locale.ROOT).contains(lower)) {
                return s;
            }
        }
        return null;
    }

    private String cleanIngredientTerm(String raw) {
        if (raw == null) return "";
        String s = raw.trim();
        s = LEADING_LABEL.matcher(s).replaceFirst("");
        // 保留 E 编码前先检查是否含 E-num
        String eCode = extractENumber(s);
        String noParen = PAREN_SUFFIX.matcher(s).replaceAll("").trim();
        noParen = noParen.replaceAll("[0-9]+(?:\\.[0-9]+)?%", "").trim();
        noParen = noParen.replaceAll("^[·•\\-*\\s]+|[。，,.;；\\s]+$", "").trim();
        if (noParen.isEmpty() && eCode != null) {
            return eCode;
        }
        return noParen;
    }

    private String extractENumber(String text) {
        if (text == null) return null;
        Matcher m = E_NUM_PATTERN.matcher(text);
        if (m.find()) {
            return "E" + m.group(1).toUpperCase(Locale.ROOT);
        }
        return null;
    }

    private String inferProductName(String explicitName, String rawText) {
        if (explicitName != null && !explicitName.isBlank()) {
            return explicitName.trim();
        }
        if (rawText != null && !rawText.isBlank()) {
            for (String line : rawText.split("[\\r\\n]+")) {
                String clean = line.trim();
                if (clean.length() >= 3 && clean.length() <= 30
                        && !clean.startsWith("配料") && !clean.startsWith("营养")
                        && !clean.startsWith("能量") && !clean.startsWith("致敏")
                        && !clean.matches("^[\\d\\s%.,:：/]+$")) {
                    return clean.replaceFirst("^(品名|产品名称|食品名称)[:：\\s]*", "").trim();
                }
            }
        }
        return "";
    }

    private String inferCategory(String text, List<Map<String, Object>> matched) {
        String lower = text.toLowerCase(Locale.ROOT);
        if (lower.contains("烤肠") || lower.contains("火腿") || lower.contains("肉脯") || lower.contains("腊肉") || lower.contains("香肠")) {
            return "熟食肉禽";
        }
        if (lower.contains("牛奶") || lower.contains("酸奶") || lower.contains("芝士") || lower.contains("奶酪") || lower.contains("milk") || lower.contains("yogurt")) {
            return "乳制品";
        }
        if (lower.contains("饼干") || lower.contains("薯片") || lower.contains("面包") || lower.contains("蛋糕") || lower.contains("巧克力") || lower.contains("cookie")) {
            return "烘烤零食";
        }
        if (lower.contains("酱") || lower.contains("醋") || lower.contains("沙拉酱") || lower.contains("sauce") || lower.contains("hummus")) {
            return "酱料调味";
        }
        if (lower.contains("茶") || lower.contains("汁") || lower.contains("汽水") || lower.contains("饮") || lower.contains("咖啡") || lower.contains("drink")) {
            return "饮品";
        }
        return "预制即食";
    }

    private String inferStorageTemp(String text, String category) {
        String lower = text.toLowerCase(Locale.ROOT);
        if (lower.contains("冷冻") || lower.contains("-18")) return "冷冻≤-18℃";
        if (lower.contains("冷藏") || lower.contains("2-6") || lower.contains("0-4") || "乳制品".equals(category)) {
            return "低温冷藏2-6℃";
        }
        return "常温避光";
    }

    private Map<String, Object> normalizeOcrNutrition(Map<String, Object> raw) {
        Map<String, Object> out = new LinkedHashMap<>();
        if (raw == null || raw.isEmpty()) {
            return out;
        }
        Double kcal = firstDouble(raw, "energyKcal100g", "energyKcal", "energy_kcal", "energy_kcal_100g", "kcal", "calories");
        if (kcal == null) {
            Double kj = firstDouble(raw, "energyKj100g", "energyKj", "energy_kj", "energy_kj_100g", "kj");
            if (kj != null) {
                kcal = Math.round((kj / 4.184) * 10.0) / 10.0;
            }
        }
        Double protein = firstDouble(raw, "proteins100g", "proteinG", "protein_g", "proteins_100g", "protein");
        Double fat = firstDouble(raw, "fat100g", "fatG", "fat_g", "fat_100g", "fat");
        Double sodium = firstDouble(raw, "sodiumMg100g", "sodiumMg", "sodium_mg", "sodium_mg_100g");
        if (sodium == null) {
            Double sodiumG = firstDouble(raw, "sodium100g", "sodium_g");
            if (sodiumG != null) {
                sodium = sodiumG * 1000.0;
            } else {
                sodium = firstDouble(raw, "sodium");
            }
        }
        Double sugar = firstDouble(raw, "sugars100g", "sugarG", "sugar_g", "sugars_100g", "sugar");

        if (kcal != null) out.put("energyKcal", round1(kcal));
        if (protein != null) out.put("proteinG", round1(protein));
        if (fat != null) out.put("fatG", round1(fat));
        if (sodium != null) out.put("sodiumMg", round1(sodium));
        if (sugar != null) out.put("sugarG", round1(sugar));
        return out;
    }

    private Double firstDouble(Map<String, Object> map, String... keys) {
        for (String k : keys) {
            Object v = map.get(k);
            if (v instanceof Number n) return n.doubleValue();
            if (v instanceof String s && !s.isBlank()) {
                try {
                    return Double.parseDouble(s.replaceAll("[^0-9.\\-]", ""));
                } catch (NumberFormatException ignored) {
                }
            }
        }
        return null;
    }

    private String decodeCsvBytes(byte[] bytes) {
        if (bytes.length >= 3 && (bytes[0] & 0xFF) == 0xEF && (bytes[1] & 0xFF) == 0xBB && (bytes[2] & 0xFF) == 0xBF) {
            return new String(bytes, 3, bytes.length - 3, StandardCharsets.UTF_8);
        }
        try {
            return StandardCharsets.UTF_8.newDecoder()
                    .onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT)
                    .decode(ByteBuffer.wrap(bytes))
                    .toString();
        } catch (CharacterCodingException e) {
            return new String(bytes, Charset.forName("GBK"));
        }
    }

    private List<List<String>> parseCsv(String text) {
        List<List<String>> rows = new ArrayList<>();
        List<String> currentRow = new ArrayList<>();
        StringBuilder field = new StringBuilder();
        boolean inQuotes = false;

        for (int i = 0; i < text.length(); i++) {
            char ch = text.charAt(i);
            if (inQuotes) {
                if (ch == '"') {
                    if (i + 1 < text.length() && text.charAt(i + 1) == '"') {
                        field.append('"');
                        i++;
                    } else {
                        inQuotes = false;
                    }
                } else {
                    field.append(ch);
                }
            } else {
                if (ch == '"') {
                    inQuotes = true;
                } else if (ch == ',') {
                    currentRow.add(field.toString());
                    field.setLength(0);
                } else if (ch == '\r') {
                    // skip CR; LF will finalize
                } else if (ch == '\n') {
                    currentRow.add(field.toString());
                    rows.add(currentRow);
                    currentRow = new ArrayList<>();
                    field.setLength(0);
                } else {
                    field.append(ch);
                }
            }
        }
        if (field.length() > 0 || !currentRow.isEmpty()) {
            currentRow.add(field.toString());
            rows.add(currentRow);
        }
        return rows;
    }

    private String cell(List<String> cols, int idx) {
        if (idx >= cols.size() || cols.get(idx) == null) return "";
        return cols.get(idx).trim();
    }

    private Integer parseOptionalInt(String raw, Integer defaultVal, String fieldLabel, List<String> errors) {
        if (raw == null || raw.isBlank()) return defaultVal;
        try {
            return Integer.parseInt(raw.trim());
        } catch (NumberFormatException e) {
            errors.add(fieldLabel + "格式错误（「" + raw + "」须为整数）");
            return defaultVal;
        }
    }

    private BigDecimal parseOptionalDecimal(String raw, BigDecimal defaultVal, String fieldLabel, List<String> errors) {
        if (raw == null || raw.isBlank()) return defaultVal;
        try {
            return new BigDecimal(raw.trim()).setScale(2, RoundingMode.HALF_UP);
        } catch (NumberFormatException e) {
            errors.add(fieldLabel + "格式错误（「" + raw + "」须为有效数字）");
            return defaultVal;
        }
    }

    private List<FoodIngredient> safeListIngredients() {
        List<FoodIngredient> list = ingredientMapper.selectList(null);
        return list != null ? list : Collections.emptyList();
    }

    private double round1(double v) {
        return Math.round(v * 10.0) / 10.0;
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
}
