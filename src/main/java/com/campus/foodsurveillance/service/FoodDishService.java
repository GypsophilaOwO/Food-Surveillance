package com.campus.foodsurveillance.service;

import com.baomidou.mybatisplus.extension.service.IService;
import com.campus.foodsurveillance.dto.DishCreateDTO;
import com.campus.foodsurveillance.model.FoodDish;

public interface FoodDishService extends IService<FoodDish> {
    FoodDish createDishWithIngredients(DishCreateDTO dto);
}
