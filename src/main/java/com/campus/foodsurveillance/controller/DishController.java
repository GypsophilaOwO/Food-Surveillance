package com.campus.foodsurveillance.controller;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.dto.DishCreateDTO;
import com.campus.foodsurveillance.model.DishIngredientRelation;
import com.campus.foodsurveillance.model.FoodDish;
import com.campus.foodsurveillance.model.FoodIngredient;
import com.campus.foodsurveillance.service.DishIngredientRelationService;
import com.campus.foodsurveillance.service.FoodDishService;
import com.campus.foodsurveillance.service.FoodIngredientService;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

import java.util.*;
import java.util.stream.Collectors;

/**
 * 菜品及配方原料管理接口
 */
@RestController
@RequestMapping("/dish")
@RequiredArgsConstructor
public class DishController {

    private final FoodDishService dishService;
    private final DishIngredientRelationService relationService;
    private final FoodIngredientService ingredientService;

    @GetMapping("/list")
    public Result<List<FoodDish>> list(@RequestParam(required = false) Long stallId) {
        LambdaQueryWrapper<FoodDish> query = new LambdaQueryWrapper<>();
        if (stallId != null) {
            query.eq(FoodDish::getStallId, stallId);
        }
        return Result.success(dishService.list(query));
    }

    @GetMapping("/{id}")
    public Result<Map<String, Object>> getDishDetail(@PathVariable Long id) {
        FoodDish dish = dishService.getById(id);
        if (dish == null) {
            return Result.error("菜品不存在");
        }
        List<DishIngredientRelation> rels = relationService.getByDishId(id);
        List<Long> ingIds = rels.stream().map(DishIngredientRelation::getIngredientId).collect(Collectors.toList());
        List<FoodIngredient> ingredients = ingIds.isEmpty() ? Collections.emptyList() : ingredientService.listByIds(ingIds);

        Map<String, Object> map = new HashMap<>();
        map.put("dish", dish);
        map.put("relations", rels);
        map.put("ingredients", ingredients);
        return Result.success(map);
    }

    @PostMapping("/create")
    public Result<FoodDish> createDish(@RequestBody DishCreateDTO dto) {
        try {
            FoodDish dish = dishService.createDishWithIngredients(dto);
            return Result.success("菜品创建及成分关联成功", dish);
        } catch (Exception e) {
            return Result.error(e.getMessage());
        }
    }
}
