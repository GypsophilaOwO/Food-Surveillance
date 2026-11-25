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
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.HashMap;
import java.util.Collections;
import java.util.stream.Collectors;

@Slf4j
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
        log.info("创建菜品请求: dishName={}, stallId={}", dto.getDishName(), dto.getStallId());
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
        log.info("菜品创建及成分关联成功: dishId={}, dishName={}, ingredientCount={}",
                dish.getId(), dish.getDishName(),
                dto.getIngredients() != null ? dto.getIngredients().size() : 0);
        return dish;
    }

    @Override
    @SuppressWarnings("unchecked")
    public List<FoodDish> listCached(Long stallId) {
        String cacheKey = stallId == null ? "dish:list:all" : "dish:list:stall:" + stallId;
        Object cached = redisUtil.get(cacheKey);
        if (cached instanceof List<?>) {
            log.debug("从缓存获取菜品列表: key={}", cacheKey);
            return (List<FoodDish>) cached;
        }
        LambdaQueryWrapper<FoodDish> query = new LambdaQueryWrapper<>();
        if (stallId != null) {
            query.eq(FoodDish::getStallId, stallId);
        }
        List<FoodDish> dishes = list(query);
        redisUtil.set(cacheKey, dishes, CACHE_EXPIRE_SECONDS);
        log.info("查询菜品列表完成: stallId={}, 共{}条记录", stallId, dishes.size());
        return dishes;
    }

    @Override
    @SuppressWarnings("unchecked")
    public Map<String, Object> getDishDetailCached(Long id) {
        String cacheKey = "dish:detail:" + id;
        Object cached = redisUtil.get(cacheKey);
        if (cached instanceof Map<?, ?>) {
            log.debug("从缓存获取菜品详情: key={}", cacheKey);
            return (Map<String, Object>) cached;
        }
        FoodDish dish = getById(id);
        if (dish == null) {
            log.warn("查询菜品详情失败, 菜品不存在: dishId={}", id);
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
        log.debug("菜品详情已加载并写入缓存: dishId={}", id);
        return detail;
    }

    @Override
    public Result<List<Map<String, Object>>> listDishDetails(Long dishId, Long stallId, String category, Integer isRaw, String keyword) {
        log.info("多表联查菜品全息档案: dishId={}, stallId={}, category={}, isRaw={}, keyword={}",
                dishId, stallId, category, isRaw, keyword);
        List<Map<String, Object>> list = foodDishMapper.listDishDetails(dishId, stallId, category, isRaw, keyword);
        log.info("多表联查菜品全息档案完成: 共{}条记录", list.size());
        return Result.success(list);
    }
}
