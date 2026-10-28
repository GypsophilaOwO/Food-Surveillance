package com.campus.foodsurveillance.service.impl;

import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.dto.DishCreateDTO;
import com.campus.foodsurveillance.mapper.FoodDishMapper;
import com.campus.foodsurveillance.model.DishIngredientRelation;
import com.campus.foodsurveillance.model.FoodDish;
import com.campus.foodsurveillance.service.DishIngredientRelationService;
import com.campus.foodsurveillance.service.FoodDishService;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

@Service
@RequiredArgsConstructor
public class FoodDishServiceImpl extends ServiceImpl<FoodDishMapper, FoodDish> implements FoodDishService {

    private final DishIngredientRelationService relationService;
    private final FoodDishMapper foodDishMapper;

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
        return dish;
    }

    @Override
    public Result<List<Map<String, Object>>> listDishDetails(Long dishId, Long stallId, String category, Integer isRaw, String keyword) {
        List<Map<String, Object>> list = foodDishMapper.listDishDetails(dishId, stallId, category, isRaw, keyword);
        return Result.success(list);
    }
}
