package com.campus.foodsurveillance.controller;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.campus.foodsurveillance.annotation.RequireRole;
import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.dto.DishCreateDTO;
import com.campus.foodsurveillance.vo.PageResultVO;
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

    @Operation(summary = "查询食品菜品基础列表", description = "支持按所属商户档口ID及CN/US数据域筛选在售食品")
    @GetMapping("/list")
    public Result<List<FoodDish>> list(
            @Parameter(description = "所属商户/档口ID(可选)") @RequestParam(required = false) Long stallId,
            @Parameter(description = "数据域分区 (CN/US)(可选)") @RequestParam(required = false) String dataDomain) {
        return Result.success(dishService.listCached(stallId, dataDomain));
    }

    @Operation(summary = "查询食品详情及其配方明细", description = "获取单菜品基本信息、关联配方比例及对应成分特征库列表")
    @GetMapping("/{id}")
    public Result<Map<String, Object>> getDishDetail(@Parameter(description = "食品菜品ID", required = true) @PathVariable Long id) {
        Map<String, Object> detail = dishService.getDishDetailCached(id);
        if (detail == null) {
            return Result.error("菜品不存在");
        }
        return Result.success(detail);
    }

    @Operation(summary = "多表联查：食品全息档案及原料溯源查询", description = "【多表JOIN】联合食品、商户、配方关联、成分特征库四张表，支持按商户、分类、生鲜、数据域及关键字动态组合查询")
    @GetMapping("/detail-list")
    public Result<List<Map<String, Object>>> listDishDetails(
            @Parameter(description = "指定食品ID(可选)") @RequestParam(required = false) Long dishId,
            @Parameter(description = "指定商户档口ID(可选)") @RequestParam(required = false) Long stallId,
            @Parameter(description = "食品分类(热炒/凉拌菜/汤煲/饮品等)(可选)") @RequestParam(required = false) String category,
            @Parameter(description = "是否含生鲜原料(1:是, 0:否)(可选)") @RequestParam(required = false) Integer isRaw,
            @Parameter(description = "搜索关键字(菜品名/原料名/商户名)(可选)") @RequestParam(required = false) String keyword,
            @Parameter(description = "数据域分区 (CN/US)(可选)") @RequestParam(required = false) String dataDomain) {
        return dishService.listDishDetails(dishId, stallId, category, isRaw, keyword, dataDomain);
    }

    @Operation(summary = "真分页多表联查：食品全息档案与原料溯源", description = "MyBatis-Plus 物理分页联查")
    @GetMapping("/detail-page")
    public Result<PageResultVO<Map<String, Object>>> pageDishDetails(
            @RequestParam(defaultValue = "1") long page,
            @RequestParam(defaultValue = "6") long size,
            @RequestParam(required = false) Long dishId,
            @RequestParam(required = false) Long stallId,
            @RequestParam(required = false) String category,
            @RequestParam(required = false) Integer isRaw,
            @RequestParam(required = false) String keyword,
            @RequestParam(required = false) String dataDomain) {
        return Result.success(dishService.listDishDetailsPage(page, size, dishId, stallId, category, isRaw, keyword, dataDomain));
    }

    @Operation(summary = "真分页查询菜品目录", description = "兼容大数据量点餐勾选与下拉检索（支持按档口、分类、CN/US域、关键字分页）")
    @GetMapping("/page")
    public Result<PageResultVO<FoodDish>> pageDishes(
            @RequestParam(defaultValue = "1") long page,
            @RequestParam(defaultValue = "12") long size,
            @RequestParam(required = false) Long stallId,
            @RequestParam(required = false) String category,
            @RequestParam(required = false) String keyword,
            @RequestParam(required = false) Integer status,
            @RequestParam(required = false) String dataDomain,
            @RequestParam(defaultValue = "false") boolean latest) {
        return Result.success(dishService.listDishesPage(page, size, stallId, category, keyword, status, dataDomain, latest));
    }

    @Operation(summary = "创建新食品并关联成分配方", description = "仅 ADMIN 或本人所属档口的 STALL_STAFF 可创建菜品")
    @RequireRole({"ADMIN", "STALL_STAFF"})
    @PostMapping("/create")
    public Result<FoodDish> createDish(@Valid @RequestBody DishCreateDTO dto) {
        if (!UserContext.canManageStall(dto.getStallId())) {
            return Result.error(403, "商户账号仅可为本人所属档口新增菜品");
        }
        try {
            FoodDish dish = dishService.createDishWithIngredients(dto);
            return Result.success("菜品创建及成分关联成功", dish);
        } catch (Exception e) {
            return Result.error(e.getMessage());
        }
    }

    @Operation(summary = "切换菜品在售/下架状态", description = "仅 ADMIN 或本人所属档口的 STALL_STAFF 可操作 (1:在售, 0:下架整顿)")
    @RequireRole({"ADMIN", "STALL_STAFF"})
    @PostMapping("/{id}/status")
    public Result<Boolean> updateStatus(@PathVariable Long id, @RequestParam Integer status) {
        if (status == null || (status != 0 && status != 1)) {
            return Result.error(400, "状态值只能为 0 或 1");
        }
        FoodDish existing = dishService.getById(id);
        if (existing == null) {
            return Result.error(404, "菜品不存在");
        }
        if (!UserContext.canManageStall(existing.getStallId())) {
            return Result.error(403, "无权操作其他档口的菜品状态");
        }
        boolean ok = dishService.updateStatusAndEvict(id, status);
        if (!ok) {
            return Result.error(404, "菜品不存在");
        }
        return Result.success("菜品状态更新成功", true);
    }
}
