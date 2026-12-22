package com.campus.foodsurveillance.service;

import com.baomidou.mybatisplus.spring.service.IService;
import com.campus.foodsurveillance.model.DishIngredientRelation;
import java.util.List;

public interface DishIngredientRelationService extends IService<DishIngredientRelation> {
    List<DishIngredientRelation> getByDishId(Long dishId);
}
