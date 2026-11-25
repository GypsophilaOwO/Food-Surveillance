package com.campus.foodsurveillance.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.campus.foodsurveillance.mapper.DishIngredientRelationMapper;
import com.campus.foodsurveillance.model.DishIngredientRelation;
import com.campus.foodsurveillance.service.DishIngredientRelationService;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.util.List;

@Slf4j
@Service
public class DishIngredientRelationServiceImpl extends ServiceImpl<DishIngredientRelationMapper, DishIngredientRelation> implements DishIngredientRelationService {

    @Override
    public List<DishIngredientRelation> getByDishId(Long dishId) {
        log.debug("查询菜品成分关联列表: dishId={}", dishId);
        return list(new LambdaQueryWrapper<DishIngredientRelation>().eq(DishIngredientRelation::getDishId, dishId));
    }
}
