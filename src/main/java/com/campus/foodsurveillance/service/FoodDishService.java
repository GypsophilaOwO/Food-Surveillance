package com.campus.foodsurveillance.service;

import com.baomidou.mybatisplus.extension.service.IService;
import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.dto.DishCreateDTO;
import com.campus.foodsurveillance.model.FoodDish;
import com.campus.foodsurveillance.vo.DishValidationResultVO;
import com.campus.foodsurveillance.vo.PageResultVO;

import java.util.List;
import java.util.Map;

public interface FoodDishService extends IService<FoodDish> {
    void evictDishCaches(Long dishId, Long stallId);
    FoodDish createDishWithIngredients(DishCreateDTO dto);
    FoodDish updateDishWithIngredients(Long dishId, DishCreateDTO dto);
    DishValidationResultVO validateDishDraft(DishCreateDTO dto, Long editingDishId);
    List<FoodDish> listCached(Long stallId);
    List<FoodDish> listCached(Long stallId, String dataDomain);
    Map<String, Object> getDishDetailCached(Long id);
    boolean updateStatusAndEvict(Long id, Integer status);

    Result<List<Map<String, Object>>> listDishDetails(Long dishId, Long stallId, String category, Integer isRaw, String keyword);
    Result<List<Map<String, Object>>> listDishDetails(Long dishId, Long stallId, String category, Integer isRaw, String keyword, String dataDomain);

    PageResultVO<Map<String, Object>> listDishDetailsPage(long page, long size, Long dishId, Long stallId, String category, Integer isRaw, String keyword);
    PageResultVO<Map<String, Object>> listDishDetailsPage(long page, long size, Long dishId, Long stallId, String category, Integer isRaw, String keyword, String dataDomain);
    PageResultVO<Map<String, Object>> listDishDetailsPage(long page, long size, Long dishId, Long stallId, String category, Integer isRaw, String keyword, String dataDomain, Long ingredientId, String clinicalTag, Integer status);

    PageResultVO<FoodDish> listDishesPage(long page, long size, Long stallId, String category, String keyword, Integer status);
    PageResultVO<FoodDish> listDishesPage(long page, long size, Long stallId, String category, String keyword, Integer status, String dataDomain);
    PageResultVO<FoodDish> listDishesPage(long page, long size, Long stallId, String category, String keyword, Integer status, String dataDomain, boolean latestFirst);
}
