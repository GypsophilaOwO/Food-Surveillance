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
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

import java.util.*;
import java.util.stream.Collectors;

/**
 * 食品菜品及配方原料管理接口
 */
@Tag(name = "5. 食品菜品及配方原料管理", description = "食品档案、多原料配方关联、制作工艺维护及多表全息档案查询")
@RestController
@RequestMapping("/dish")
@RequiredArgsConstructor
public class DishController {

    private final FoodDishService dishService;
    private final DishIngredientRelationService relationService;
    private final FoodIngredientService ingredientService;

    @Operation(summary = "查询食品菜品基础列表", description = "支持按所属商户档口ID筛选在售食品")
    @GetMapping("/list")
    public Result<List<FoodDish>> list(@Parameter(description = "所属商户/档口ID(可选)") @RequestParam(required = false) Long stallId) {
        LambdaQueryWrapper<FoodDish> query = new LambdaQueryWrapper<>();
        if (stallId != null) {
            query.eq(FoodDish::getStallId, stallId);
        }
        return Result.success(dishService.list(query));
    }

    @Operation(summary = "查询食品详情及其配方明细", description = "获取单菜品基本信息、关联配方比例及对应成分特征库列表")
    @GetMapping("/{id}")
    public Result<Map<String, Object>> getDishDetail(@Parameter(description = "食品菜品ID", required = true) @PathVariable Long id) {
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

    @Operation(summary = "多表联查：食品全息档案及原料溯源查询", description = "【多表JOIN】联合食品、商户、配方关联、成分特征库四张表，支持按商户、分类、生鲜及关键字动态组合查询")
    @GetMapping("/detail-list")
    public Result<List<Map<String, Object>>> listDishDetails(
            @Parameter(description = "指定食品ID(可选)") @RequestParam(required = false) Long dishId,
            @Parameter(description = "指定商户档口ID(可选)") @RequestParam(required = false) Long stallId,
            @Parameter(description = "食品分类(热炒/凉拌菜/汤煲/饮品等)(可选)") @RequestParam(required = false) String category,
            @Parameter(description = "是否含生鲜原料(1:是, 0:否)(可选)") @RequestParam(required = false) Integer isRaw,
            @Parameter(description = "搜索关键字(菜品名/原料名/商户名)(可选)") @RequestParam(required = false) String keyword) {
        return dishService.listDishDetails(dishId, stallId, category, isRaw, keyword);
    }

    @Operation(summary = "创建新食品并关联成分配方", description = "录入新菜品并同步关联投料比例、生熟标记等配方成分")
    @PostMapping("/create")
    public Result<FoodDish> createDish(@Valid @RequestBody DishCreateDTO dto) {
        try {
            FoodDish dish = dishService.createDishWithIngredients(dto);
            return Result.success("菜品创建及成分关联成功", dish);
        } catch (Exception e) {
            return Result.error(e.getMessage());
        }
    }
}
