package com.campus.foodsurveillance.controller;

import com.campus.foodsurveillance.annotation.OwnerChange;

import com.campus.foodsurveillance.annotation.RequireRole;
import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.dto.IngredientCreateDTO;
import com.campus.foodsurveillance.model.FoodIngredient;
import com.campus.foodsurveillance.service.FoodIngredientService;
import com.campus.foodsurveillance.vo.PageResultVO;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

import java.util.List;

/**
 * 食品成分与添加剂特征库管理接口
 */
@Tag(name = "4. 食品成分与添加剂特征库", description = "食材原料及添加剂毒理学特征、嘌呤指数、升糖指数、GB 7718致敏原及临床风控标签管理")
@RestController
@RequestMapping("/ingredient")
@RequiredArgsConstructor
public class IngredientController {

    private final FoodIngredientService ingredientService;

    @Operation(summary = "查询食品成分/添加剂库", description = "支持按成分分类（原料蔬菜、水果与饮品、水产海鲜、调味品与油脂、食品添加剂等）筛选成分库")
    @GetMapping("/list")
    public Result<List<FoodIngredient>> list(@Parameter(description = "成分大类(可选)") @RequestParam(required = false) String category) {
        return Result.success(ingredientService.listCached(category));
    }

    @Operation(summary = "分页多维检索成分特征库", description = "支持按分类、名称/E编码/临床标签关键词、致敏原及隐患等级分页筛选")
    @GetMapping("/page")
    public Result<PageResultVO<FoodIngredient>> page(
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "15") int size,
            @RequestParam(required = false) String category,
            @RequestParam(required = false) String keyword,
            @RequestParam(required = false) Integer commonAllergen,
            @RequestParam(required = false) Integer minHazardLevel) {
        return Result.success(ingredientService.pageIngredients(page, size, category, keyword, commonAllergen, minHazardLevel));
    }

    @Operation(summary = "查询指定成分详情", description = "根据成分ID获取其毒理机制、嘌呤等级、致敏原代码与临床风控标签")
    @GetMapping("/{id}")
    public Result<FoodIngredient> getById(@Parameter(description = "成分主键ID", required = true) @PathVariable Long id) {
        return Result.success(ingredientService.getById(id));
    }

    @Operation(summary = "新增食品原料或添加剂", description = "仅 ADMIN 或 STALL_STAFF 可录入新成分")
    @RequireRole({"ADMIN", "STALL_STAFF"})
    @PostMapping("/create")
    @OwnerChange(OwnerChange.Kind.INGREDIENT_CREATE)
    public Result<FoodIngredient> create(@Valid @RequestBody IngredientCreateDTO dto) {
        String allergenCode = dto.getAllergenCode() != null && !dto.getAllergenCode().isBlank()
                ? dto.getAllergenCode().trim().toUpperCase()
                : null;
        String clinicalTags = dto.getClinicalTags() != null && !dto.getClinicalTags().isBlank()
                ? dto.getClinicalTags().trim()
                : null;
        String eNum = dto.getAdditiveENumber() != null && !dto.getAdditiveENumber().isBlank()
                ? dto.getAdditiveENumber().trim().toUpperCase()
                : null;
        Integer commonAllergen = dto.getCommonAllergen() != null
                ? dto.getCommonAllergen()
                : (allergenCode != null ? 1 : 0);
        if (commonAllergen == 0) {
            allergenCode = null;
        }
        FoodIngredient ingredient = FoodIngredient.builder()
                .name(dto.getName().trim())
                .category(dto.getCategory().trim())
                .hazardLevel(dto.getHazardLevel() != null ? dto.getHazardLevel() : 0)
                .purineLevel(dto.getPurineLevel() != null ? dto.getPurineLevel() : "LOW")
                .glycemicIndex(dto.getGlycemicIndex() != null ? dto.getGlycemicIndex() : "LOW")
                .commonAllergen(commonAllergen)
                .allergenCode(allergenCode)
                .clinicalTags(clinicalTags)
                .additiveENumber(eNum)
                .description(dto.getDescription())
                .build();
        ingredientService.createAndEvict(ingredient);
        return Result.success("成分添加成功", ingredient);
    }
}
