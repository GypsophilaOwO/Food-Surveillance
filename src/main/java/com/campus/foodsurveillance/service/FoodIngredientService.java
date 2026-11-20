package com.campus.foodsurveillance.service;

import com.baomidou.mybatisplus.extension.service.IService;
import com.campus.foodsurveillance.model.FoodIngredient;

import java.util.List;

public interface FoodIngredientService extends IService<FoodIngredient> {
    List<FoodIngredient> listCached(String category);
    void createAndEvict(FoodIngredient ingredient);
}
