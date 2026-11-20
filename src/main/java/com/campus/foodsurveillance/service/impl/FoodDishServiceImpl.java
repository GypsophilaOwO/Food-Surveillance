package com.campus.foodsurveillance.service.impl;

import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.dto.DishCreateDTO;
import com.campus.foodsurveillance.mapper.FoodDishMapper;
import com.campus.foodsurveillance.model.DishIngredientRelation;
import com.campus.foodsurveillance.model.FoodDish;
import com.campus.foodsurveillance.service.DishIngredientRelationService;
import com.campus.foodsurveillance.service.FoodDishService;
import com.campus.foodsurveillance.service.FoodIngredientService;
import com.campus.foodsurveillance.util.RedisUtil;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.HashMap;
import java.util.Collections;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
public class FoodDishServiceImpl extends ServiceImpl<FoodDishMapper, FoodDish> implements FoodDishService {

    private final DishIngredientRelationService relationService;
    private final FoodDishMapper foodDishMapper;
    private final FoodIngredientService ingredientService;
    private final RedisUtil redisUtil;
    private static final long CACHE_EXPIRE_SECONDS = 300;

    @Override
    @Transactional(rollbackFor = Exception.class)
    public FoodDish createDishWithIngredients(DishCreateDTO dto) {
        FoodDish dish = FoodDish.builder()
                .stallId(dto.getStallId())
                .dishName(dto.getDishName())
                .category(dto.getCategory())
                .price(dto.getPrice())
                .cookingMethod(dto.getCookingMethod())
                .shelfLifeHours(dto.getShelfLifeHours() != null ? dto.getShelfLifeHours() : 4)
                .storageTemp(dto.getStorageTemp() != null ? dto.getStorageTemp() : "常温")
                .status(1)
                .createTime(LocalDateTime.now())
                .build();
        save(dish);

        if (dto.getIngredients() != null && !dto.getIngredients().isEmpty()) {
            for (DishCreateDTO.IngredientItem item : dto.getIngredients()) {
                DishIngredientRelation rel = DishIngredientRelation.builder()
                        .dishId(dish.getId())
                        .ingredientId(item.getIngredientId())
                        .proportion(item.getProportion())
                        .dosageMg(item.getDosageMg())
                        .isRaw(item.getIsRaw() != null ? item.getIsRaw() : 0)
                        .build();
                relationService.save(rel);
            }
        }
        redisUtil.delete("dish:list:all");
        redisUtil.delete("dish:list:stall:" + dto.getStallId());
        redisUtil.delete("dish:detail:" + dish.getId());
        return dish;
    }

    @Override
    @SuppressWarnings("unchecked")
    public List<FoodDish> listCached(Long stallId) {
        String cacheKey = stallId == null ? "dish:list:all" : "dish:list:stall:" + stallId;
        Object cached = redisUtil.get(cacheKey);
        if (cached instanceof List<?>) {
            return (List<FoodDish>) cached;
        }
        LambdaQueryWrapper<FoodDish> query = new LambdaQueryWrapper<>();
        if (stallId != null) {
            query.eq(FoodDish::getStallId, stallId);
        }
        List<FoodDish> dishes = list(query);
        redisUtil.set(cacheKey, dishes, CACHE_EXPIRE_SECONDS);
        return dishes;
    }

    @Override
    @SuppressWarnings("unchecked")
    public Map<String, Object> getDishDetailCached(Long id) {
        String cacheKey = "dish:detail:" + id;
        Object cached = redisUtil.get(cacheKey);
        if (cached instanceof Map<?, ?>) {
            return (Map<String, Object>) cached;
        }
        FoodDish dish = getById(id);
        if (dish == null) {
            return null;
        }
        List<DishIngredientRelation> relations = relationService.getByDishId(id);
        List<Long> ingredientIds = relations.stream()
                .map(DishIngredientRelation::getIngredientId).collect(Collectors.toList());
        Map<String, Object> detail = new HashMap<>();
        detail.put("dish", dish);
        detail.put("relations", relations);
        detail.put("ingredients", ingredientIds.isEmpty()
                ? Collections.emptyList() : ingredientService.listByIds(ingredientIds));
        redisUtil.set(cacheKey, detail, CACHE_EXPIRE_SECONDS);
        return detail;
    }

    @Override
    public Result<List<Map<String, Object>>> listDishDetails(Long dishId, Long stallId, String category, Integer isRaw, String keyword) {
        List<Map<String, Object>> list = foodDishMapper.listDishDetails(dishId, stallId, category, isRaw, keyword);
        return Result.success(list);
    }
}
