package com.campus.foodsurveillance.controller;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.model.FoodIngredient;
import com.campus.foodsurveillance.service.FoodIngredientService;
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
@Tag(name = "4. 食品成分与添加剂特征库", description = "食材原料及添加剂毒理学特征、嘌呤指数、升糖指数及致敏原管理")
@RestController
@RequestMapping("/ingredient")
@RequiredArgsConstructor
public class IngredientController {

    private final FoodIngredientService ingredientService;

    @Operation(summary = "查询食品成分/添加剂库", description = "支持按成分分类（原料蔬菜、水产海鲜、食品添加剂等）筛选成分库")
    @GetMapping("/list")
    public Result<List<FoodIngredient>> list(@Parameter(description = "成分大类(可选)") @RequestParam(required = false) String category) {
        LambdaQueryWrapper<FoodIngredient> query = new LambdaQueryWrapper<>();
        if (category != null && !category.isBlank()) {
            query.eq(FoodIngredient::getCategory, category);
        }
        return Result.success(ingredientService.list(query));
    }

    @Operation(summary = "查询指定成分详情", description = "根据成分ID获取其毒理机制、嘌呤等级与致敏原属性")
    @GetMapping("/{id}")
    public Result<FoodIngredient> getById(@Parameter(description = "成分主键ID", required = true) @PathVariable Long id) {
        return Result.success(ingredientService.getById(id));
    }

    @Operation(summary = "新增食品原料或添加剂", description = "录入新成分并登记其基础风险等级与生化指标")
    @PostMapping("/create")
    public Result<FoodIngredient> create(@Valid @RequestBody FoodIngredient ingredient) {
        ingredientService.save(ingredient);
        return Result.success("成分添加成功", ingredient);
    }
}
