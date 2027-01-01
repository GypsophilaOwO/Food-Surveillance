package com.campus.foodsurveillance.controller;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.metadata.IPage;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.dto.DishCheckDTO;
import com.campus.foodsurveillance.dto.MultiDishCrossCheckDTO;
import com.campus.foodsurveillance.mapper.CrossHazardRuleMapper;
import com.campus.foodsurveillance.mapper.DrugFoodConflictMapper;
import com.campus.foodsurveillance.mapper.FoodAdditiveStandardMapper;
import com.campus.foodsurveillance.mapper.FoodHazardControlGuideMapper;
import com.campus.foodsurveillance.mapper.FoodIngredientMapper;
import com.campus.foodsurveillance.model.CrossHazardRule;
import com.campus.foodsurveillance.model.DrugFoodConflict;
import com.campus.foodsurveillance.model.FoodAdditiveStandard;
import com.campus.foodsurveillance.model.FoodHazardControlGuide;
import com.campus.foodsurveillance.model.FoodIngredient;
import com.campus.foodsurveillance.search.SmartSearchService;
import com.campus.foodsurveillance.service.CrossHazardDetectionService;
import com.campus.foodsurveillance.util.RedisUtil;
import com.campus.foodsurveillance.vo.CrossHazardDetailVO;
import com.campus.foodsurveillance.vo.DishSafetyReportVO;
import com.campus.foodsurveillance.vo.OcrScanResultVO;
import com.campus.foodsurveillance.vo.PageResultVO;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.jspecify.annotations.Nullable;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.util.*;
import java.util.stream.Collectors;

/**
 * 成分交叉隐患检测与权威食安知识库接口
 */
@Tag(name = "6. 食品成分交叉隐患检测", description = "单食品成分相克、跨食品同餐搭配生化冲突笛卡尔积扫描与权威食安毒理法规知识库")
@RestController
@RequestMapping("/cross-hazard")
public class CrossHazardController {
    @org.springframework.beans.factory.annotation.Value("${food.public-site:false}")
    private boolean publicSite;


    private static final String KNOWLEDGE_SUMMARY_CACHE_KEY = "knowledge:authority:summary:v3";
    private static final String DRUG_CATALOG_CACHE_KEY = "knowledge:drug:catalog:v1";

    private final CrossHazardDetectionService crossHazardDetectionService;
    private final CrossHazardRuleMapper crossHazardRuleMapper;
    private final FoodIngredientMapper foodIngredientMapper;
    private final FoodAdditiveStandardMapper foodAdditiveStandardMapper;
    private final DrugFoodConflictMapper drugFoodConflictMapper;
    private final FoodHazardControlGuideMapper foodHazardControlGuideMapper;
    private final RedisUtil redisUtil;
    private final SmartSearchService smartSearchService;

    public CrossHazardController(
            CrossHazardDetectionService crossHazardDetectionService,
            CrossHazardRuleMapper crossHazardRuleMapper) {
        this(crossHazardDetectionService, crossHazardRuleMapper, null, null, null, null, null, null);
    }

    @Autowired
    public CrossHazardController(
            CrossHazardDetectionService crossHazardDetectionService,
            CrossHazardRuleMapper crossHazardRuleMapper,
            FoodIngredientMapper foodIngredientMapper,
            FoodAdditiveStandardMapper foodAdditiveStandardMapper,
            DrugFoodConflictMapper drugFoodConflictMapper,
            FoodHazardControlGuideMapper foodHazardControlGuideMapper,
            RedisUtil redisUtil,
            @Nullable SmartSearchService smartSearchService) {
        this.crossHazardDetectionService = crossHazardDetectionService;
        this.crossHazardRuleMapper = crossHazardRuleMapper;
        this.foodIngredientMapper = foodIngredientMapper;
        this.foodAdditiveStandardMapper = foodAdditiveStandardMapper;
        this.drugFoodConflictMapper = drugFoodConflictMapper;
        this.foodHazardControlGuideMapper = foodHazardControlGuideMapper;
        this.redisUtil = redisUtil;
        this.smartSearchService = smartSearchService;
    }

    @Operation(summary = "查询成分交叉毒理规则库", description = "获取基于 EFSA/FDA/GB 2760/卫健委 WS/T 560 构建的权威化学毒理与法规交叉规则")
    @GetMapping("/rules")
    public Result<List<CrossHazardRule>> listRules() {
        List<CrossHazardRule> rules = crossHazardRuleMapper.selectList(null);
        if (foodIngredientMapper != null && rules != null && !rules.isEmpty()) {
            Set<Long> ids = new HashSet<>();
            for (CrossHazardRule r : rules) {
                if (r.getIngredientAId() != null) ids.add(r.getIngredientAId());
                if (r.getIngredientBId() != null) ids.add(r.getIngredientBId());
            }
            if (!ids.isEmpty()) {
                Map<Long, String> nameMap = foodIngredientMapper.selectByIds(ids).stream()
                        .collect(Collectors.toMap(FoodIngredient::getId, FoodIngredient::getName, (a, b) -> a));
                for (CrossHazardRule r : rules) {
                    r.setIngredientAName(nameMap.getOrDefault(r.getIngredientAId(), "成分#" + r.getIngredientAId()));
                    r.setIngredientBName(nameMap.getOrDefault(r.getIngredientBId(), "成分#" + r.getIngredientBId()));
                }
            }
        }
        return Result.success(rules);
    }

    @Operation(summary = "权威食安知识库总览统计", description = "汇总成分交叉法规库(29)、高危食材/致病菌/GB 7718 防控库(26)、GB 2760/OFF/EFSA 添加剂毒理库(309)及 NMPA 药食冲突库(64)规模与出处")
    @GetMapping("/knowledge-summary")
    @SuppressWarnings("unchecked")
    public Result<Map<String, Object>> getKnowledgeSummary() {
        if (redisUtil != null) {
            Object cached = redisUtil.get(KNOWLEDGE_SUMMARY_CACHE_KEY);
            if (cached instanceof Map<?, ?> map) {
                return Result.success((Map<String, Object>) map);
            }
        }
        long crossRuleCount = crossHazardRuleMapper.selectCount(null);
        long additiveCount = foodAdditiveStandardMapper != null ? foodAdditiveStandardMapper.selectCount(null) : 0L;
        long efsaAdiCount = foodAdditiveStandardMapper != null
                ? foodAdditiveStandardMapper.selectCount(new LambdaQueryWrapper<FoodAdditiveStandard>()
                .isNotNull(FoodAdditiveStandard::getEfsaAdi)
                .ne(FoodAdditiveStandard::getEfsaAdi, ""))
                : 0L;
        long highExposureCount = foodAdditiveStandardMapper != null
                ? foodAdditiveStandardMapper.selectCount(new LambdaQueryWrapper<FoodAdditiveStandard>()
                .eq(FoodAdditiveStandard::getEfsaOverexposure, "high"))
                : 0L;
        long drugConflictCount = drugFoodConflictMapper != null ? drugFoodConflictMapper.selectCount(null) : 0L;
        long hazardGuideCount = foodHazardControlGuideMapper != null ? foodHazardControlGuideMapper.selectCount(null) : 0L;

        Map<String, Object> summary = new LinkedHashMap<>();
        summary.put("crossRuleCount", crossRuleCount);
        summary.put("additiveCount", additiveCount);
        summary.put("efsaAdiCount", efsaAdiCount);
        summary.put("highExposureCount", highExposureCount);
        summary.put("drugConflictCount", drugConflictCount);
        summary.put("hazardGuideCount", hazardGuideCount);
        summary.put("sources", List.of(
                "GB 2760-2024 (FoodAudit-AG 校准图谱)",
                "Open Food Facts & EFSA OpenFoodTox 3.0",
                "FDA Bad Bug Book & CFSA / GB 31654-2021",
                "GB 7718-2025 强制致敏原标准",
                "NMPA 药品说明书与临床药学共识"
        ));
        if (redisUtil != null) {
            redisUtil.set(KNOWLEDGE_SUMMARY_CACHE_KEY, summary, 300);
        }
        return Result.success(summary);
    }

    @Operation(summary = "分页查询高危食材天然毒素、致病菌及GB 7718致敏原防控指南", description = "涵盖 FDA Bad Bug Book、CFSA、GB 31654-2021 及 GB 7718-2025 八大类强制致敏原隐形载体")
    @GetMapping("/hazard-guides")
    public Result<PageResultVO<FoodHazardControlGuide>> pageHazardGuides(
            @Parameter(description = "页码") @RequestParam(defaultValue = "1") long page,
            @Parameter(description = "每页条数") @RequestParam(defaultValue = "12") long size,
            @Parameter(description = "关键词(食材/毒素/致病菌/隐形载体)") @RequestParam(required = false) String keyword,
            @Parameter(description = "分类") @RequestParam(required = false) String hazardCategory,
            @Parameter(description = "严重等级: CRITICAL/HIGH/MEDIUM") @RequestParam(required = false) String severity) {
        if (foodHazardControlGuideMapper == null) {
            return Result.success(PageResultVO.<FoodHazardControlGuide>builder()
                    .records(Collections.emptyList()).total(0L).page(1L).size(size).pages(0L).build());
        }
        long safePage = Math.max(1L, page);
        long safeSize = Math.min(50L, Math.max(1L, size));
        LambdaQueryWrapper<FoodHazardControlGuide> wrapper = new LambdaQueryWrapper<>();
        if (hazardCategory != null && !hazardCategory.isBlank()) {
            wrapper.eq(FoodHazardControlGuide::getHazardCategory, hazardCategory.trim());
        }
        if (severity != null && !severity.isBlank()) {
            wrapper.eq(FoodHazardControlGuide::getSeverity, severity.trim().toUpperCase());
        }
        if (keyword != null && !keyword.isBlank()) {
            String kw = keyword.trim();
            if (smartSearchService != null) {
                List<Long> matchedIds = smartSearchService.matchHazardGuideIds(kw);
                if (matchedIds == null || matchedIds.isEmpty()) {
                    return Result.success(PageResultVO.<FoodHazardControlGuide>builder()
                            .records(Collections.emptyList()).total(0L).page(safePage).size(safeSize).pages(0L).build());
                }
                wrapper.in(FoodHazardControlGuide::getId, matchedIds);
            } else {
                wrapper.and(w -> w.like(FoodHazardControlGuide::getTitle, kw)
                        .or().like(FoodHazardControlGuide::getRiskAgent, kw)
                        .or().like(FoodHazardControlGuide::getTriggerKeywords, kw)
                        .or().like(FoodHazardControlGuide::getHiddenCarriers, kw)
                        .or().like(FoodHazardControlGuide::getCcpControlMeasure, kw));
            }
        }
        wrapper.orderByAsc(FoodHazardControlGuide::getId);
        IPage<FoodHazardControlGuide> pageRes = foodHazardControlGuideMapper.selectPage(new Page<>(safePage, safeSize), wrapper);
        return Result.success(PageResultVO.<FoodHazardControlGuide>builder()
                .records(pageRes.getRecords())
                .total(pageRes.getTotal())
                .page(pageRes.getCurrent())
                .size(pageRes.getSize())
                .pages(pageRes.getPages())
                .build());
    }

    @Operation(summary = "按菜品ID自动匹配后厨加工控制红线 (CCP)", description = "根据菜品原料与工艺自动关联天然毒素/食源性致病菌防控红线")
    @GetMapping("/hazard-guides/match")
    public Result<List<FoodHazardControlGuide>> matchHazardGuides(@RequestParam Long dishId) {
        return Result.success(crossHazardDetectionService.matchHazardGuidesForDish(dishId));
    }

    @Operation(summary = "获取按临床系统分组的常用药物目录", description = "供个人健康档案配置常用药并联动 NMPA 药食相互作用实时拦截")
    @GetMapping("/drug-catalog")
    @SuppressWarnings("unchecked")
    public Result<List<Map<String, Object>>> getDrugCatalog() {
        if (redisUtil != null) {
            Object cached = redisUtil.get(DRUG_CATALOG_CACHE_KEY);
            if (cached instanceof List<?> list) {
                return Result.success((List<Map<String, Object>>) list);
            }
        }
        if (drugFoodConflictMapper == null) {
            return Result.success(Collections.emptyList());
        }
        List<DrugFoodConflict> all = drugFoodConflictMapper.selectList(null);
        Map<String, Set<String>> grouped = new LinkedHashMap<>();
        for (DrugFoodConflict c : all) {
            String cat = (c.getDrugCategory() != null && !c.getDrugCategory().isBlank())
                    ? c.getDrugCategory() : "其他临床用药";
            if (c.getDrugName() != null && !c.getDrugName().isBlank()) {
                grouped.computeIfAbsent(cat, k -> new LinkedHashSet<>()).add(c.getDrugName());
            }
        }
        List<Map<String, Object>> catalog = new ArrayList<>();
        for (Map.Entry<String, Set<String>> e : grouped.entrySet()) {
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("category", e.getKey());
            item.put("drugs", new ArrayList<>(e.getValue()));
            catalog.add(item);
        }
        if (redisUtil != null) {
            redisUtil.set(DRUG_CATALOG_CACHE_KEY, catalog, 300);
        }
        return Result.success(catalog);
    }

    @Operation(summary = "分页查询权威食品添加剂标准与毒理库", description = "支持按中英文名/E编码/CNS/INS、GB 2760 风险级(A/B/C)及 EFSA 过暴露风险检索")
    @GetMapping("/additives")
    public Result<PageResultVO<FoodAdditiveStandard>> pageAdditives(
            @Parameter(description = "页码") @RequestParam(defaultValue = "1") long page,
            @Parameter(description = "每页条数") @RequestParam(defaultValue = "12") long size,
            @Parameter(description = "关键词(中英文名/E编码/CAS/功能)") @RequestParam(required = false) String keyword,
            @Parameter(description = "GB 2760 风险级: A/B/C") @RequestParam(required = false) String riskLevel,
            @Parameter(description = "EFSA 过暴露风险: high/moderate/no") @RequestParam(required = false) String efsaOverexposure) {
        if (foodAdditiveStandardMapper == null) {
            return Result.success(PageResultVO.<FoodAdditiveStandard>builder()
                    .records(Collections.emptyList()).total(0L).page(1L).size(size).pages(0L).build());
        }
        long safePage = Math.max(1L, page);
        long safeSize = Math.min(50L, Math.max(1L, size));
        LambdaQueryWrapper<FoodAdditiveStandard> wrapper = new LambdaQueryWrapper<>();
        if (riskLevel != null && !riskLevel.isBlank()) {
            wrapper.eq(FoodAdditiveStandard::getRiskLevel, riskLevel.trim().toUpperCase());
        }
        if (efsaOverexposure != null && !efsaOverexposure.isBlank()) {
            wrapper.eq(FoodAdditiveStandard::getEfsaOverexposure, efsaOverexposure.trim().toLowerCase());
        }
        if (keyword != null && !keyword.isBlank()) {
            String kw = keyword.trim();
            if (smartSearchService != null) {
                List<Long> matchedIds = smartSearchService.matchAdditiveIds(kw);
                if (matchedIds == null || matchedIds.isEmpty()) {
                    return Result.success(PageResultVO.<FoodAdditiveStandard>builder()
                            .records(Collections.emptyList()).total(0L).page(safePage).size(safeSize).pages(0L).build());
                }
                wrapper.in(FoodAdditiveStandard::getId, matchedIds);
            } else {
                wrapper.and(w -> w.like(FoodAdditiveStandard::getCnName, kw)
                        .or().like(FoodAdditiveStandard::getEnName, kw)
                        .or().like(FoodAdditiveStandard::getENumber, kw)
                        .or().like(FoodAdditiveStandard::getFunctionalClass, kw)
                        .or().like(FoodAdditiveStandard::getHealthWarnings, kw));
            }
        }
        wrapper.orderByAsc(FoodAdditiveStandard::getId);
        IPage<FoodAdditiveStandard> pageRes = foodAdditiveStandardMapper.selectPage(new Page<>(safePage, safeSize), wrapper);
        return Result.success(PageResultVO.<FoodAdditiveStandard>builder()
                .records(pageRes.getRecords())
                .total(pageRes.getTotal())
                .page(pageRes.getCurrent())
                .size(pageRes.getSize())
                .pages(pageRes.getPages())
                .build());
    }

    @Operation(summary = "分页查询 NMPA 临床药食相互作用库", description = "检索常用慢病药品与食物/配料的临床冲突机制与用药膳食建议")
    @GetMapping("/drug-conflicts")
    public Result<PageResultVO<DrugFoodConflict>> pageDrugConflicts(
            @Parameter(description = "页码") @RequestParam(defaultValue = "1") long page,
            @Parameter(description = "每页条数") @RequestParam(defaultValue = "12") long size,
            @Parameter(description = "关键词(药名/食物关键词/作用机制)") @RequestParam(required = false) String keyword,
            @Parameter(description = "严重等级: HIGH/MEDIUM/LOW") @RequestParam(required = false) String severity) {
        if (drugFoodConflictMapper == null) {
            return Result.success(PageResultVO.<DrugFoodConflict>builder()
                    .records(Collections.emptyList()).total(0L).page(1L).size(size).pages(0L).build());
        }
        long safePage = Math.max(1L, page);
        long safeSize = Math.min(50L, Math.max(1L, size));
        LambdaQueryWrapper<DrugFoodConflict> wrapper = new LambdaQueryWrapper<>();
        if (severity != null && !severity.isBlank()) {
            wrapper.eq(DrugFoodConflict::getSeverity, severity.trim().toUpperCase());
        }
        if (keyword != null && !keyword.isBlank()) {
            String kw = keyword.trim();
            if (smartSearchService != null) {
                List<Long> matchedIds = smartSearchService.matchDrugConflictIds(kw);
                if (matchedIds == null || matchedIds.isEmpty()) {
                    return Result.success(PageResultVO.<DrugFoodConflict>builder()
                            .records(Collections.emptyList()).total(0L).page(safePage).size(safeSize).pages(0L).build());
                }
                wrapper.in(DrugFoodConflict::getId, matchedIds);
            } else {
                wrapper.and(w -> w.like(DrugFoodConflict::getDrugName, kw)
                        .or().like(DrugFoodConflict::getFoodKeywords, kw)
                        .or().like(DrugFoodConflict::getMechanism, kw)
                        .or().like(DrugFoodConflict::getDescription, kw));
            }
        }
        wrapper.orderByAsc(DrugFoodConflict::getId);
        IPage<DrugFoodConflict> pageRes = drugFoodConflictMapper.selectPage(new Page<>(safePage, safeSize), wrapper);
        return Result.success(PageResultVO.<DrugFoodConflict>builder()
                .records(pageRes.getRecords())
                .total(pageRes.getTotal())
                .page(pageRes.getCurrent())
                .size(pageRes.getSize())
                .pages(pageRes.getPages())
                .build());
    }

    @Operation(summary = "单食品成分交叉检测与机器学习隐患分析", description = "针对单道菜品的多成分进行配对碰撞扫描，输出毒理机制与 AI 预测风险等级")
    @PostMapping("/inspect-dish")
    public Result<DishSafetyReportVO> inspectDish(@Valid @RequestBody DishCheckDTO dto) {
        if (dto.getDishId() == null) {
            return Result.error(400, "菜品ID不能为空");
        }
        DishSafetyReportVO report = crossHazardDetectionService.inspectDish(dto);
        return Result.success("成分交叉检测完成", report);
    }

    @Operation(summary = "跨食品同餐搭配交叉相克检测", description = "消费者同时选购多道菜品时，汇聚全部原料进行笛卡尔积交叉扫描，拦截同餐相克反应（如海鲜+腌肉合成亚硝胺）")
    @PostMapping("/detect-multi-dish")
    public Result<List<CrossHazardDetailVO>> detectMultiDish(@Valid @RequestBody MultiDishCrossCheckDTO dto) {
        if (dto.getDishIds() == null || dto.getDishIds().size() < 2) {
            return Result.error(400, "跨菜品检测至少需要选择两个菜品");
        }
        if (publicSite && dto.getDishIds().size() > 12) {
            return Result.error(400, "公开体验每次最多选择 12 道菜品");
        }
        List<CrossHazardDetailVO> details = crossHazardDetectionService.detectMultiDishCrossHazards(dto);
        return Result.success("跨菜品成分碰撞检测完成", details);
    }

    public record LabelText(@NotBlank(message = "请填写配料表")
                            @Size(max = 2000, message = "包装文字最多 2000 个字符") String text) {}

    @Operation(summary = "核对手动填写或校正的包装配料表")
    @PostMapping(value = "/scan-label-text", consumes = MediaType.APPLICATION_JSON_VALUE)
    public Result<OcrScanResultVO> scanLabelText(@Valid @RequestBody LabelText input) {
        try {
            return Result.success("配料核对完成", crossHazardDetectionService.scanLabelText(input.text()));
        } catch (IllegalArgumentException e) {
            return Result.error(400, e.getMessage());
        } catch (Exception e) {
            return Result.error(503, "暂时无法核对标签，请稍后重试");
        }
    }

    @Operation(summary = "配料表/食品包装拍照 OCR 一键扫雷", description = "上传配料表图片后离线 OCR 提取配料并送入 PyTorch 评估风险、致敏原与 NOVA 分级")
    @PostMapping(value = "/scan-label-image", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public Result<OcrScanResultVO> scanLabelImage(@RequestPart("file") MultipartFile file,
            @RequestParam(defaultValue = "false") boolean includeGuidance) {
        try {
            OcrScanResultVO scan = includeGuidance ? crossHazardDetectionService.scanPackagePhoto(file)
                    : crossHazardDetectionService.scanLabelImage(file);
            return Result.success(Boolean.TRUE.equals(scan.getHasIngredientList())
                    ? "配料表 OCR 识图风险研判完成" : "请补拍配料表，尚未评估风险", scan);
        } catch (IllegalStateException e) {
            return Result.error(413, e.getMessage());
        } catch (IllegalArgumentException e) {
            return Result.error(400, e.getMessage());
        } catch (Exception e) {
            return Result.error(publicSite ? "图片识别未完成，请换用清晰的配料表图片" : e.getMessage());
        }
    }
}
