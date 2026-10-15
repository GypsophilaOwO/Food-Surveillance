package com.campus.foodsurveillance.service;

import com.baomidou.mybatisplus.extension.service.IService;
import com.campus.foodsurveillance.model.DishIngredientRelation;
import java.util.List;

public interface DishIngredientRelationService extends IService<DishIngredientRelation> {
    List<DishIngredientRelation> getByDishId(Long dishId);
}
