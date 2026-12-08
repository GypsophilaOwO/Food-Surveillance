package com.campus.foodsurveillance.service;

import com.baomidou.mybatisplus.extension.service.IService;
import com.campus.foodsurveillance.model.FoodIngredient;
import com.campus.foodsurveillance.vo.PageResultVO;

import java.util.List;

public interface FoodIngredientService extends IService<FoodIngredient> {
    List<FoodIngredient> listCached(String category);
    PageResultVO<FoodIngredient> pageIngredients(int page, int size, String category, String keyword, Integer commonAllergen, Integer minHazardLevel);
    void createAndEvict(FoodIngredient ingredient);
}
