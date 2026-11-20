package com.campus.foodsurveillance.service;

import com.baomidou.mybatisplus.extension.service.IService;
import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.dto.DishCreateDTO;
import com.campus.foodsurveillance.model.FoodDish;

import java.util.List;
import java.util.Map;

public interface FoodDishService extends IService<FoodDish> {
    FoodDish createDishWithIngredients(DishCreateDTO dto);
    List<FoodDish> listCached(Long stallId);
    Map<String, Object> getDishDetailCached(Long id);

    /**
     * 多表联查：查询食品全息档案、出品商户与原料配比明细
     */
    Result<List<Map<String, Object>>> listDishDetails(Long dishId, Long stallId, String category, Integer isRaw, String keyword);
}
