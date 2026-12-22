package com.campus.foodsurveillance.service.impl;

import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.baomidou.mybatisplus.core.metadata.IPage;
import com.campus.foodsurveillance.vo.PageResultVO;
import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.dto.DishCreateDTO;
import com.campus.foodsurveillance.exception.AccessDeniedException;
import com.campus.foodsurveillance.exception.ResourceNotFoundException;
import com.campus.foodsurveillance.mapper.FoodDishMapper;
import com.campus.foodsurveillance.model.DishIngredientRelation;
import com.campus.foodsurveillance.model.FoodDish;
import com.campus.foodsurveillance.search.SmartSearchService;
import com.campus.foodsurveillance.service.DishIngredientRelationService;
import com.campus.foodsurveillance.service.DishQualityValidator;
import com.campus.foodsurveillance.service.FoodDishService;
import com.campus.foodsurveillance.service.FoodIngredientService;
import com.campus.foodsurveillance.util.RedisUtil;
import com.campus.foodsurveillance.vo.DishValidationResultVO;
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
    private final DishQualityValidator dishQualityValidator;
    private static final long CACHE_EXPIRE_SECONDS = 300;

    public FoodDishServiceImpl(
            DishIngredientRelationService relationService,
            FoodDishMapper foodDishMapper,
            FoodIngredientService ingredientService,
            RedisUtil redisUtil) {
        this(relationService, foodDishMapper, ingredientService, redisUtil, null, null);
    }

    public FoodDishServiceImpl(
            DishIngredientRelationService relationService,
            FoodDishMapper foodDishMapper,
            FoodIngredientService ingredientService,
            RedisUtil redisUtil,
            @Nullable SmartSearchService smartSearchService) {
        this(relationService, foodDishMapper, ingredientService, redisUtil, smartSearchService, null);
    }

    @Autowired
    public FoodDishServiceImpl(
            DishIngredientRelationService relationService,
            FoodDishMapper foodDishMapper,
            FoodIngredientService ingredientService,
            RedisUtil redisUtil,
            @Nullable SmartSearchService smartSearchService,
            @Nullable DishQualityValidator dishQualityValidator) {
        this.relationService = relationService;
        this.foodDishMapper = foodDishMapper;
        this.ingredientService = ingredientService;
        this.redisUtil = redisUtil;
        this.smartSearchService = smartSearchService;
        this.dishQualityValidator = dishQualityValidator;
    }

    @Override
    public DishValidationResultVO validateDishDraft(DishCreateDTO dto, Long editingDishId) {
        if (dishQualityValidator == null) {
            return DishValidationResultVO.builder()
                    .valid(true)
                    .hardErrors(Collections.emptyList())
                    .softWarnings(Collections.emptyList())
                    .completenessScore(100)
                    .checklist(Collections.emptyList())
                    .estimatedNutrition(Collections.emptyMap())
                    .matchedAllergens(Collections.emptyList())
                    .matchedClinicalTags(Collections.emptyList())
                    .matchedCcpGuides(Collections.emptyList())
                    .targetStatusOnSave("STALL_STAFF".equalsIgnoreCase(UserContext.getCurrentUserRole()) ? 2 : 1)
                    .targetStatusLabel("STALL_STAFF".equalsIgnoreCase(UserContext.getCurrentUserRole())
                            ? "商户提交将进入「待监管审核」" : "监管员录入直接上架")
                    .build();
        }
        return dishQualityValidator.validateAndEstimate(dto, editingDishId);
    }

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private com.campus.foodsurveillance.service.ChangeJournal journal;

    @Override
    @Transactional(rollbackFor = Exception.class)
    public FoodDish createDishWithIngredients(DishCreateDTO dto) {
        log.info("创建菜品请求: dishName={}, stallId={}", dto.getDishName(), dto.getStallId());
        DishValidationResultVO validation = null;
        if (dishQualityValidator != null) {
            validation = dishQualityValidator.validateAndEstimate(dto, null);
            if (!validation.isValid()) {
                throw new IllegalArgumentException(String.join("；", validation.getHardErrors()));
            }
        }
        String domain = normalizeDomain(dto.getDataDomain());
        if (domain == null && dto.getStallId() != null) {
            domain = normalizeDomain(foodDishMapper.selectStallDomain(dto.getStallId()));
        }
        if (domain == null) {
            domain = "CN";
        }
        int initialStatus = "STALL_STAFF".equalsIgnoreCase(UserContext.getCurrentUserRole()) ? 2 : 1;
        FoodDish dish = FoodDish.builder()
                .stallId(dto.getStallId())
                .dishName(dto.getDishName().trim())
                .category(dto.getCategory())
                .price(dto.getPrice())
                .cookingMethod(dto.getCookingMethod())
                .shelfLifeHours(dto.getShelfLifeHours() != null ? dto.getShelfLifeHours() : 4)
                .storageTemp(dto.getStorageTemp() != null ? dto.getStorageTemp() : "常温")
                .status(initialStatus)
                .dataDomain(domain)
                .energyKcal(dto.getEnergyKcal())
                .proteinG(dto.getProteinG())
                .fatG(dto.getFatG())
                .sodiumMg(dto.getSodiumMg())
                .sugarG(dto.getSugarG())
                .createTime(LocalDateTime.now())
                .build();
        if (dishQualityValidator != null && validation != null) {
            dishQualityValidator.applyValidatedNutrition(dish, validation);
        }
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
        if (journal != null && UserContext.isAdmin()) journal.createdDish(dish.getId());
        evictDishCaches(dish.getId(), dto.getStallId());
        log.info("菜品创建及成分关联成功: dishId={}, dishName={}, dataDomain={}, status={}, ingredientCount={}",
                dish.getId(), dish.getDishName(), domain, initialStatus,
                dto.getIngredients() != null ? dto.getIngredients().size() : 0);
        return dish;
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public FoodDish updateDishWithIngredients(Long dishId, DishCreateDTO dto) {
        FoodDish existing = getById(dishId);
        if (existing == null) {
            throw new ResourceNotFoundException("菜品不存在: " + dishId);
        }
        String currentRole = UserContext.getCurrentUserRole();
        if ("STALL_STAFF".equalsIgnoreCase(currentRole)) {
            if (!UserContext.canManageStall(existing.getStallId())) {
                throw new AccessDeniedException("商户账号仅可编辑本人所属档口的菜品与配方");
            }
            if (dto.getStallId() != null && !existing.getStallId().equals(dto.getStallId())) {
                throw new AccessDeniedException("商户账号不可将菜品划转至其他档口");
            }
        }

        Long targetStallId = dto.getStallId() != null ? dto.getStallId() : existing.getStallId();
        dto.setStallId(targetStallId);

        DishValidationResultVO validation = null;
        if (dishQualityValidator != null) {
            validation = dishQualityValidator.validateAndEstimate(dto, dishId);
            if (!validation.isValid()) {
                throw new IllegalArgumentException(String.join("；", validation.getHardErrors()));
            }
        }

        String domain = normalizeDomain(dto.getDataDomain());
        if (domain == null) {
            domain = normalizeDomain(foodDishMapper.selectStallDomain(targetStallId));
        }
        if (domain == null) {
            domain = existing.getDataDomain() != null ? existing.getDataDomain() : "CN";
        }

        Long oldStallId = existing.getStallId();
        existing.setStallId(targetStallId);
        existing.setDishName(dto.getDishName().trim());
        existing.setCategory(dto.getCategory());
        existing.setPrice(dto.getPrice());
        existing.setCookingMethod(dto.getCookingMethod());
        existing.setShelfLifeHours(dto.getShelfLifeHours() != null ? dto.getShelfLifeHours() : existing.getShelfLifeHours());
        existing.setStorageTemp(dto.getStorageTemp() != null ? dto.getStorageTemp() : existing.getStorageTemp());
        existing.setDataDomain(domain);
        if (dto.getEnergyKcal() != null) existing.setEnergyKcal(dto.getEnergyKcal());
        if (dto.getProteinG() != null) existing.setProteinG(dto.getProteinG());
        if (dto.getFatG() != null) existing.setFatG(dto.getFatG());
        if (dto.getSodiumMg() != null) existing.setSodiumMg(dto.getSodiumMg());
        if (dto.getSugarG() != null) existing.setSugarG(dto.getSugarG());

        if (dishQualityValidator != null && validation != null) {
            dishQualityValidator.applyValidatedNutrition(existing, validation);
        }

        // 商户修改在售菜品(status=1)或修改已下架菜品并勾选重新提审时，流转为待监管审核 (2)，杜绝绕过监管私改配方
        if ("STALL_STAFF".equalsIgnoreCase(currentRole)) {
            if (Integer.valueOf(1).equals(existing.getStatus())
                    || (Integer.valueOf(0).equals(existing.getStatus()) && Boolean.TRUE.equals(dto.getResubmitForAudit()))) {
                existing.setStatus(2);
            }
        }

        updateById(existing);

        relationService.remove(new LambdaQueryWrapper<DishIngredientRelation>()
                .eq(DishIngredientRelation::getDishId, dishId));
        if (dto.getIngredients() != null) {
            for (DishCreateDTO.IngredientItem item : dto.getIngredients()) {
                DishIngredientRelation rel = DishIngredientRelation.builder()
                        .dishId(dishId)
                        .ingredientId(item.getIngredientId())
                        .proportion(item.getProportion())
                        .dosageMg(item.getDosageMg())
                        .isRaw(item.getIsRaw() != null ? item.getIsRaw() : 0)
                        .build();
                relationService.save(rel);
            }
        }

        evictDishCaches(dishId, oldStallId);
        if (oldStallId != null && !oldStallId.equals(targetStallId)) {
            evictDishCaches(dishId, targetStallId);
        }
        log.info("菜品与配方编辑补录完成: dishId={}, dishName={}, status={}, ingredientCount={}",
                dishId, existing.getDishName(), existing.getStatus(),
                dto.getIngredients() != null ? dto.getIngredients().size() : 0);
        return existing;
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

    @Override
    public void evictDishCaches(Long dishId, Long stallId) {
        InspectionWorkflow.afterCommit(() -> clearCaches(dishId, stallId));
    }

    private void clearCaches(Long dishId, Long stallId) {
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
        redisUtil.delete(AiGovernanceServiceImpl.ANALYTICS_CACHE_PREFIX + ":ALL");
        redisUtil.delete(AiGovernanceServiceImpl.ANALYTICS_CACHE_PREFIX + ":CN");
        redisUtil.delete(AiGovernanceServiceImpl.ANALYTICS_CACHE_PREFIX + ":US");
        if (smartSearchService != null) {
            smartSearchService.evictIndex();
        }
    }
}
