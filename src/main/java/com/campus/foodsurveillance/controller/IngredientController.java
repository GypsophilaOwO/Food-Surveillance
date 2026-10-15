package com.campus.foodsurveillance.controller;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.model.FoodIngredient;
import com.campus.foodsurveillance.service.FoodIngredientService;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

import java.util.List;

/**
 * 成分/食材/添加剂库管理接口
 */
@RestController
@RequestMapping("/ingredient")
@RequiredArgsConstructor
public class IngredientController {

    private final FoodIngredientService ingredientService;

    @GetMapping("/list")
    public Result<List<FoodIngredient>> list(@RequestParam(required = false) String category) {
        LambdaQueryWrapper<FoodIngredient> query = new LambdaQueryWrapper<>();
        if (category != null && !category.isBlank()) {
            query.eq(FoodIngredient::getCategory, category);
        }
        return Result.success(ingredientService.list(query));
    }

    @GetMapping("/{id}")
    public Result<FoodIngredient> getById(@PathVariable Long id) {
        return Result.success(ingredientService.getById(id));
    }

    @PostMapping("/create")
    public Result<FoodIngredient> create(@RequestBody FoodIngredient ingredient) {
        ingredientService.save(ingredient);
        return Result.success("成分添加成功", ingredient);
    }
}
