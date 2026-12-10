package com.campus.foodsurveillance.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.metadata.IPage;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.campus.foodsurveillance.mapper.FoodIngredientMapper;
import com.campus.foodsurveillance.model.FoodIngredient;
import com.campus.foodsurveillance.search.SmartSearchService;
import com.campus.foodsurveillance.service.FoodIngredientService;
import com.campus.foodsurveillance.util.RedisUtil;
import com.campus.foodsurveillance.vo.PageResultVO;
import lombok.extern.slf4j.Slf4j;
import org.springframework.lang.Nullable;
import org.springframework.stereotype.Service;

import java.util.Collections;
import java.util.List;

@Slf4j
@Service
public class FoodIngredientServiceImpl extends ServiceImpl<FoodIngredientMapper, FoodIngredient> implements FoodIngredientService {

    private static final String CACHE_PREFIX = "ingredient:list:v2:";
    private final RedisUtil redisUtil;
    private final SmartSearchService smartSearchService;

    public FoodIngredientServiceImpl(RedisUtil redisUtil, @Nullable SmartSearchService smartSearchService) {
        this.redisUtil = redisUtil;
        this.smartSearchService = smartSearchService;
    }

    @Override
    @SuppressWarnings("unchecked")
    public List<FoodIngredient> listCached(String category) {
        String cacheKey = CACHE_PREFIX + (category == null || category.isBlank() ? "all" : category.trim());
        Object cached = redisUtil.get(cacheKey);
        if (cached instanceof List<?>) {
            log.debug("从缓存获取食品成分列表: key={}", cacheKey);
            return (List<FoodIngredient>) cached;
        }
        LambdaQueryWrapper<FoodIngredient> query = new LambdaQueryWrapper<>();
        if (category != null && !category.isBlank()) {
            query.eq(FoodIngredient::getCategory, category.trim());
        }
        query.orderByAsc(FoodIngredient::getCategory).orderByAsc(FoodIngredient::getId);
        List<FoodIngredient> ingredients = list(query);
        redisUtil.set(cacheKey, ingredients, 300);
        log.info("查询食品成分列表完成: category={}, 共{}条记录", category, ingredients.size());
        return ingredients;
    }

    @Override
    public PageResultVO<FoodIngredient> pageIngredients(
            int page,
            int size,
            String category,
            String keyword,
            Integer commonAllergen,
            Integer minHazardLevel) {
        int safePage = Math.max(1, page);
        int safeSize = Math.min(50, Math.max(1, size));

        LambdaQueryWrapper<FoodIngredient> query = new LambdaQueryWrapper<>();
        if (category != null && !category.isBlank()) {
            query.eq(FoodIngredient::getCategory, category.trim());
        }
        if (commonAllergen != null && (commonAllergen == 0 || commonAllergen == 1)) {
            query.eq(FoodIngredient::getCommonAllergen, commonAllergen);
        }
        if (minHazardLevel != null && minHazardLevel >= 0) {
            query.ge(FoodIngredient::getHazardLevel, minHazardLevel);
        }
        if (keyword != null && !keyword.isBlank()) {
            String kw = keyword.trim();
            if (smartSearchService != null) {
                List<Long> matchedIds = smartSearchService.matchIngredientIds(kw);
                if (matchedIds == null || matchedIds.isEmpty()) {
                    return PageResultVO.<FoodIngredient>builder()
                            .records(Collections.emptyList())
                            .total(0L)
                            .page((long) safePage)
                            .size((long) safeSize)
                            .pages(0L)
                            .build();
                }
                query.in(FoodIngredient::getId, matchedIds);
            } else {
                query.and(w -> w.like(FoodIngredient::getName, kw)
                        .or().like(FoodIngredient::getClinicalTags, kw)
                        .or().like(FoodIngredient::getAdditiveENumber, kw)
                        .or().like(FoodIngredient::getAllergenCode, kw)
                        .or().like(FoodIngredient::getDescription, kw));
            }
        }
        query.orderByDesc(FoodIngredient::getHazardLevel)
                .orderByAsc(FoodIngredient::getId);

        IPage<FoodIngredient> res = page(new Page<>(safePage, safeSize), query);
        return PageResultVO.<FoodIngredient>builder()
                .records(res.getRecords())
                .total(res.getTotal())
                .page(res.getCurrent())
                .size(res.getSize())
                .pages(res.getPages())
                .build();
    }

    @Override
    public void createAndEvict(FoodIngredient ingredient) {
        log.info("新增食品成分: name={}, category={}", ingredient.getName(), ingredient.getCategory());
        save(ingredient);
        redisUtil.delete(CACHE_PREFIX + "all");
        if (ingredient.getCategory() != null) {
            redisUtil.delete(CACHE_PREFIX + ingredient.getCategory().trim());
        }
        if (smartSearchService != null) {
            smartSearchService.evictIndex();
        }
        log.info("食品成分添加成功并清除缓存: id={}, name={}", ingredient.getId(), ingredient.getName());
    }
}
