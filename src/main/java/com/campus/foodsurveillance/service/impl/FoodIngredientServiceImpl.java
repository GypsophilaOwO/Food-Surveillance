package com.campus.foodsurveillance.service.impl;

import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.campus.foodsurveillance.mapper.FoodIngredientMapper;
import com.campus.foodsurveillance.model.FoodIngredient;
import com.campus.foodsurveillance.service.FoodIngredientService;
import com.campus.foodsurveillance.util.RedisUtil;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

import java.util.List;

@Service
@RequiredArgsConstructor
public class FoodIngredientServiceImpl extends ServiceImpl<FoodIngredientMapper, FoodIngredient> implements FoodIngredientService {
    private final RedisUtil redisUtil;

    @Override
    @SuppressWarnings("unchecked")
    public List<FoodIngredient> listCached(String category) {
        String cacheKey = "ingredient:list:" + (category == null ? "all" : category);
        Object cached = redisUtil.get(cacheKey);
        if (cached instanceof List<?>) return (List<FoodIngredient>) cached;
        LambdaQueryWrapper<FoodIngredient> query = new LambdaQueryWrapper<>();
        if (category != null && !category.isBlank()) query.eq(FoodIngredient::getCategory, category);
        List<FoodIngredient> ingredients = list(query);
        redisUtil.set(cacheKey, ingredients, 300);
        return ingredients;
    }

    @Override
    public void createAndEvict(FoodIngredient ingredient) {
        save(ingredient);
        redisUtil.delete("ingredient:list:all");
        if (ingredient.getCategory() != null) redisUtil.delete("ingredient:list:" + ingredient.getCategory());
    }
}
