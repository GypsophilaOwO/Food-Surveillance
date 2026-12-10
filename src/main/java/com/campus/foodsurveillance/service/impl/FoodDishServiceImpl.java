package com.campus.foodsurveillance.service.impl;

import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.baomidou.mybatisplus.core.metadata.IPage;
import com.campus.foodsurveillance.vo.PageResultVO;
import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.dto.DishCreateDTO;
import com.campus.foodsurveillance.mapper.FoodDishMapper;
import com.campus.foodsurveillance.model.DishIngredientRelation;
import com.campus.foodsurveillance.model.FoodDish;
import com.campus.foodsurveillance.search.SmartSearchService;
import com.campus.foodsurveillance.service.DishIngredientRelationService;
import com.campus.foodsurveillance.service.FoodDishService;
import com.campus.foodsurveillance.service.FoodIngredientService;
import com.campus.foodsurveillance.util.RedisUtil;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.lang.Nullable;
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
public class FoodDishServiceImpl extends ServiceImpl<FoodDishMapper, FoodDish> implements FoodDishService {

    private final DishIngredientRelationService relationService;
    private final FoodDishMapper foodDishMapper;
    private final FoodIngredientService ingredientService;
    private final RedisUtil redisUtil;
    private final SmartSearchService smartSearchService;
    private static final long CACHE_EXPIRE_SECONDS = 300;

    public FoodDishServiceImpl(
            DishIngredientRelationService relationService,
            FoodDishMapper foodDishMapper,
            FoodIngredientService ingredientService,
            RedisUtil redisUtil) {
        this(relationService, foodDishMapper, ingredientService, redisUtil, null);
    }

    @Autowired
    public FoodDishServiceImpl(
            DishIngredientRelationService relationService,
            FoodDishMapper foodDishMapper,
            FoodIngredientService ingredientService,
            RedisUtil redisUtil,
            @Nullable SmartSearchService smartSearchService) {
        this.relationService = relationService;
        this.foodDishMapper = foodDishMapper;
        this.ingredientService = ingredientService;
        this.redisUtil = redisUtil;
        this.smartSearchService = smartSearchService;
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public FoodDish createDishWithIngredients(DishCreateDTO dto) {
        log.info("创建菜品请求: dishName={}, stallId={}", dto.getDishName(), dto.getStallId());
        String domain = normalizeDomain(dto.getDataDomain());
        if (domain == null && dto.getStallId() != null) {
            domain = normalizeDomain(foodDishMapper.selectStallDomain(dto.getStallId()));
        }
        if (domain == null) {
            domain = "CN";
        }
        FoodDish dish = FoodDish.builder()
                .stallId(dto.getStallId())
                .dishName(dto.getDishName())
                .category(dto.getCategory())
                .price(dto.getPrice())
                .cookingMethod(dto.getCookingMethod())
                .shelfLifeHours(dto.getShelfLifeHours() != null ? dto.getShelfLifeHours() : 4)
                .storageTemp(dto.getStorageTemp() != null ? dto.getStorageTemp() : "常温")
                .status(1)
                .dataDomain(domain)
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
        evictDishCaches(dish.getId(), dto.getStallId());
        log.info("菜品创建及成分关联成功: dishId={}, dishName={}, dataDomain={}, ingredientCount={}",
                dish.getId(), dish.getDishName(), domain,
                dto.getIngredients() != null ? dto.getIngredients().size() : 0);
        return dish;
    }

    @Override
    public List<FoodDish> listCached(Long stallId) {
        return listCached(stallId, null);
    }

    @Override
    @SuppressWarnings("unchecked")
    public List<FoodDish> listCached(Long stallId, String dataDomain) {
        String normDomain = normalizeDomain(dataDomain);
        String cacheKey = (stallId == null ? "dish:list:all" : "dish:list:stall:" + stallId)
                + (normDomain == null ? "" : ":domain:" + normDomain);
        Object cached = redisUtil.get(cacheKey);
        if (cached instanceof List<?>) {
            log.debug("从缓存获取菜品列表: key={}", cacheKey);
            return (List<FoodDish>) cached;
        }
        LambdaQueryWrapper<FoodDish> query = new LambdaQueryWrapper<>();
        if (stallId != null) {
            query.eq(FoodDish::getStallId, stallId);
        }
        if (normDomain != null) {
            query.eq(FoodDish::getDataDomain, normDomain);
        }
        List<FoodDish> dishes = list(query);
        redisUtil.set(cacheKey, dishes, CACHE_EXPIRE_SECONDS);
        log.info("查询菜品列表完成: stallId={}, domain={}, 共{}条记录", stallId, normDomain, dishes.size());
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
        return listDishDetails(dishId, stallId, category, isRaw, keyword, null);
    }

    @Override
    @SuppressWarnings("unchecked")
    public Result<List<Map<String, Object>>> listDishDetails(Long dishId, Long stallId, String category, Integer isRaw, String keyword, String dataDomain) {
        String normDomain = normalizeDomain(dataDomain);
        log.info("多表联查菜品全息档案: dishId={}, stallId={}, category={}, isRaw={}, keyword={}, dataDomain={}",
                dishId, stallId, category, isRaw, keyword, normDomain);
        boolean isDefaultQuery = dishId == null && stallId == null && normDomain == null
                && (category == null || category.isBlank())
                && isRaw == null
                && (keyword == null || keyword.isBlank());
        if (isDefaultQuery) {
            Object cached = redisUtil.get("dish:details:default");
            if (cached instanceof List<?>) {
                log.debug("命中默认全息菜品缓存: key=dish:details:default");
                return Result.success((List<Map<String, Object>>) cached);
            }
        }
        List<Map<String, Object>> list = foodDishMapper.listDishDetails(dishId, stallId, category, isRaw, keyword, normDomain);
        if (isDefaultQuery) {
            redisUtil.set("dish:details:default", list, CACHE_EXPIRE_SECONDS);
        }
        log.info("多表联查菜品全息档案完成: 共{}条记录", list.size());
        return Result.success(list);
    }

    @Override
    public boolean updateStatusAndEvict(Long id, Integer status) {
        FoodDish dish = getById(id);
        if (dish == null) {
            return false;
        }
        dish.setStatus(status);
        boolean updated = updateById(dish);
        evictDishCaches(id, dish.getStallId());
        log.info("菜品状态更新并清除缓存: dishId={}, status={}, updated={}", id, status, updated);
        return updated;
    }

    @Override
    public PageResultVO<FoodDish> listDishesPage(
            long page, long size, Long stallId, String category, String keyword, Integer status) {
        return listDishesPage(page, size, stallId, category, keyword, status, null);
    }

    @Override
    public PageResultVO<FoodDish> listDishesPage(
            long page, long size, Long stallId, String category, String keyword, Integer status, String dataDomain) {
        return listDishesPage(page, size, stallId, category, keyword, status, dataDomain, false);
    }

    @Override
    public PageResultVO<FoodDish> listDishesPage(
            long page, long size, Long stallId, String category, String keyword, Integer status, String dataDomain, boolean latestFirst) {
        long safePage = Math.max(1L, page);
        long safeSize = Math.min(50L, Math.max(1L, size));
        String normDomain = normalizeDomain(dataDomain);
        LambdaQueryWrapper<FoodDish> wrapper = new LambdaQueryWrapper<>();
        if (stallId != null) {
            wrapper.eq(FoodDish::getStallId, stallId);
        }
        if (normDomain != null) {
            wrapper.eq(FoodDish::getDataDomain, normDomain);
        }
        if (category != null && !category.isBlank()) {
            wrapper.eq(FoodDish::getCategory, category.trim());
        }
        if (status != null) {
            wrapper.eq(FoodDish::getStatus, status);
        }
        if (keyword != null && !keyword.isBlank()) {
            String kw = keyword.trim();
            if (smartSearchService != null) {
                List<Long> matchedIds = smartSearchService.matchDishIds(kw, normDomain);
                if (matchedIds == null || matchedIds.isEmpty()) {
                    return PageResultVO.<FoodDish>builder()
                            .records(Collections.emptyList())
                            .total(0L)
                            .page(safePage)
                            .size(safeSize)
                            .pages(0L)
                            .build();
                }
                wrapper.in(FoodDish::getId, matchedIds);
            } else {
                wrapper.and(w -> w.like(FoodDish::getDishName, kw).or().like(FoodDish::getCategory, kw));
            }
        }
        if (latestFirst) {
            wrapper.orderByDesc(FoodDish::getId);
        } else {
            wrapper.orderByAsc(FoodDish::getId);
        }
        IPage<FoodDish> pageRes = page(new Page<>(safePage, safeSize), wrapper);
        return PageResultVO.<FoodDish>builder()
                .records(pageRes.getRecords())
                .total(pageRes.getTotal())
                .page(pageRes.getCurrent())
                .size(pageRes.getSize())
                .pages(pageRes.getPages())
                .build();
    }

    @Override
    public PageResultVO<Map<String, Object>> listDishDetailsPage(
            long page, long size, Long dishId, Long stallId, String category, Integer isRaw, String keyword) {
        return listDishDetailsPage(page, size, dishId, stallId, category, isRaw, keyword, null);
    }

    @Override
    public PageResultVO<Map<String, Object>> listDishDetailsPage(
            long page, long size, Long dishId, Long stallId, String category, Integer isRaw, String keyword, String dataDomain) {
        return listDishDetailsPage(page, size, dishId, stallId, category, isRaw, keyword, dataDomain, null, null, null);
    }

    @Override
    public PageResultVO<Map<String, Object>> listDishDetailsPage(
            long page, long size, Long dishId, Long stallId, String category, Integer isRaw, String keyword,
            String dataDomain, Long ingredientId, String clinicalTag, Integer status) {
        long safePage = Math.max(1L, page);
        long safeSize = Math.min(50L, Math.max(1L, size));
        String normDomain = normalizeDomain(dataDomain);
        String normTag = (clinicalTag == null || clinicalTag.isBlank()) ? null : clinicalTag.trim().toUpperCase();
        String sqlKeyword = keyword;
        List<Long> smartMatchedIds = null;
        if (keyword != null && !keyword.isBlank() && smartSearchService != null) {
            smartMatchedIds = smartSearchService.matchDishIds(keyword.trim(), normDomain);
            if (smartMatchedIds == null || smartMatchedIds.isEmpty()) {
                return PageResultVO.<Map<String, Object>>builder()
                        .records(Collections.emptyList())
                        .total(0L)
                        .page(safePage)
                        .size(safeSize)
                        .pages(0L)
                        .build();
            }
            sqlKeyword = null;
        }
        IPage<Long> idPage = foodDishMapper.selectMatchedDishIdsPage(
                new Page<>(safePage, safeSize), dishId, stallId, category, isRaw, sqlKeyword, normDomain,
                ingredientId, normTag, status, smartMatchedIds);
        List<Long> matchedIds = idPage.getRecords();
        List<Map<String, Object>> details = matchedIds.isEmpty()
                ? Collections.emptyList()
                : foodDishMapper.listDishDetailsByIds(matchedIds);
        return PageResultVO.<Map<String, Object>>builder()
                .records(details)
                .total(idPage.getTotal())
                .page(idPage.getCurrent())
                .size(idPage.getSize())
                .pages(idPage.getPages())
                .build();
    }

    private String normalizeDomain(String dataDomain) {
        if (dataDomain == null || dataDomain.isBlank()) {
            return null;
        }
        String up = dataDomain.trim().toUpperCase();
        return ("CN".equals(up) || "US".equals(up)) ? up : null;
    }

    private void evictDishCaches(Long dishId, Long stallId) {
        redisUtil.delete("dish:list:all");
        redisUtil.delete("dish:list:all:domain:CN");
        redisUtil.delete("dish:list:all:domain:US");
        if (stallId != null) {
            redisUtil.delete("dish:list:stall:" + stallId);
            redisUtil.delete("dish:list:stall:" + stallId + ":domain:CN");
            redisUtil.delete("dish:list:stall:" + stallId + ":domain:US");
        }
        if (dishId != null) {
            redisUtil.delete("dish:detail:" + dishId);
        }
        redisUtil.delete("dish:details:default");
        redisUtil.delete("inspection:overview:stats");
        redisUtil.delete("inspection:overview:stats:CN");
        redisUtil.delete("inspection:overview:stats:US");
        if (smartSearchService != null) {
            smartSearchService.evictIndex();
        }
    }
}
