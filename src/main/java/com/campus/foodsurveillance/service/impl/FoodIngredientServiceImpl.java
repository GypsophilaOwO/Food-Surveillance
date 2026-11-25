package com.campus.foodsurveillance.service.impl;

import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.campus.foodsurveillance.mapper.FoodIngredientMapper;
import com.campus.foodsurveillance.model.FoodIngredient;
import com.campus.foodsurveillance.service.FoodIngredientService;
import com.campus.foodsurveillance.util.RedisUtil;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.util.List;

@Slf4j
@Service
@RequiredArgsConstructor
public class FoodIngredientServiceImpl extends ServiceImpl<FoodIngredientMapper, FoodIngredient> implements FoodIngredientService {
    private final RedisUtil redisUtil;

    @Override
    @SuppressWarnings("unchecked")
    public List<FoodIngredient> listCached(String category) {
        String cacheKey = "ingredient:list:" + (category == null ? "all" : category);
        Object cached = redisUtil.get(cacheKey);
        if (cached instanceof List<?>) {
            log.debug("从缓存获取食品成分列表: key={}", cacheKey);
            return (List<FoodIngredient>) cached;
        }
        LambdaQueryWrapper<FoodIngredient> query = new LambdaQueryWrapper<>();
        if (category != null && !category.isBlank()) query.eq(FoodIngredient::getCategory, category);
        List<FoodIngredient> ingredients = list(query);
        redisUtil.set(cacheKey, ingredients, 300);
        log.info("查询食品成分列表完成: category={}, 共{}条记录", category, ingredients.size());
        return ingredients;
    }

    @Override
    public void createAndEvict(FoodIngredient ingredient) {
        log.info("新增食品成分: name={}, category={}", ingredient.getName(), ingredient.getCategory());
        save(ingredient);
        redisUtil.delete("ingredient:list:all");
        if (ingredient.getCategory() != null) redisUtil.delete("ingredient:list:" + ingredient.getCategory());
        log.info("食品成分添加成功并清除缓存: id={}, name={}", ingredient.getId(), ingredient.getName());
    }
}
