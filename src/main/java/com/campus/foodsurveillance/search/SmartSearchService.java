package com.campus.foodsurveillance.search;

import com.campus.foodsurveillance.mapper.CanteenStallMapper;
import com.campus.foodsurveillance.mapper.CrossHazardRuleMapper;
import com.campus.foodsurveillance.mapper.DishIngredientRelationMapper;
import com.campus.foodsurveillance.mapper.DrugFoodConflictMapper;
import com.campus.foodsurveillance.mapper.FoodAdditiveStandardMapper;
import com.campus.foodsurveillance.mapper.FoodDishMapper;
import com.campus.foodsurveillance.mapper.FoodHazardControlGuideMapper;
import com.campus.foodsurveillance.mapper.FoodIngredientMapper;
import com.campus.foodsurveillance.model.CanteenStall;
import com.campus.foodsurveillance.model.CrossHazardRule;
import com.campus.foodsurveillance.model.DishIngredientRelation;
import com.campus.foodsurveillance.model.DrugFoodConflict;
import com.campus.foodsurveillance.model.FoodAdditiveStandard;
import com.campus.foodsurveillance.model.FoodDish;
import com.campus.foodsurveillance.model.FoodHazardControlGuide;
import com.campus.foodsurveillance.model.FoodIngredient;
import com.campus.foodsurveillance.vo.SearchSuggestionVO;
import lombok.extern.slf4j.Slf4j;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * 全站通用数据驱动智能检索引擎：
 * - 自动从数据库实时构建轻量内存拼音/同义词/跳字索引（60 秒自动刷新 + 写操作主动失效）
 * - 以后在前端或数据库新增任意菜品、成分、档口、添加剂、药食规则，均无需改代码自动支持俗称、方言、跳字、全拼与首字母检索
 */
@Slf4j
@Service
public class SmartSearchService {

    private static final long SNAPSHOT_TTL_MS = 60_000L;

    private final SmartSearchMatcher matcher = new SmartSearchMatcher();

    private final FoodDishMapper dishMapper;
    private final CanteenStallMapper stallMapper;
    private final FoodIngredientMapper ingredientMapper;
    private final DishIngredientRelationMapper relationMapper;
    private final FoodAdditiveStandardMapper additiveMapper;
    private final DrugFoodConflictMapper drugMapper;
    private final FoodHazardControlGuideMapper guideMapper;
    private final CrossHazardRuleMapper crossRuleMapper;

    private volatile IndexSnapshot cachedSnapshot;
    private volatile long snapshotLoadedAtMs = 0L;

    public SmartSearchService(
            FoodDishMapper dishMapper,
            CanteenStallMapper stallMapper,
            FoodIngredientMapper ingredientMapper,
            DishIngredientRelationMapper relationMapper,
            @Nullable FoodAdditiveStandardMapper additiveMapper,
            @Nullable DrugFoodConflictMapper drugMapper,
            @Nullable FoodHazardControlGuideMapper guideMapper,
            @Nullable CrossHazardRuleMapper crossRuleMapper
    ) {
        this.dishMapper = dishMapper;
        this.stallMapper = stallMapper;
        this.ingredientMapper = ingredientMapper;
        this.relationMapper = relationMapper;
        this.additiveMapper = additiveMapper;
        this.drugMapper = drugMapper;
        this.guideMapper = guideMapper;
        this.crossRuleMapper = crossRuleMapper;
    }

    private record IndexSnapshot(
            List<SmartSearchMatcher.IndexedDoc> dishes,
            List<SmartSearchMatcher.IndexedDoc> stalls,
            List<SmartSearchMatcher.IndexedDoc> ingredients,
            List<SmartSearchMatcher.IndexedDoc> additives,
            List<SmartSearchMatcher.IndexedDoc> drugs,
            List<SmartSearchMatcher.IndexedDoc> guides,
            List<SmartSearchMatcher.IndexedDoc> rules
    ) {
    }

    /**
     * 写操作后主动清除内存索引，确保新增菜品/配料/档口即时可搜。
     */
    public void evictIndex() {
        this.snapshotLoadedAtMs = 0L;
        this.cachedSnapshot = null;
    }

    public List<Long> matchDishIds(String keyword, String dataDomain) {
        if (keyword == null || keyword.isBlank()) {
            return null;
        }
        return matcher.search(keyword, getSnapshot().dishes(), dataDomain)
                .stream()
                .map(h -> h.doc().id())
                .collect(Collectors.toList());
    }

    public List<Long> matchStallIds(String keyword, String dataDomain) {
        if (keyword == null || keyword.isBlank()) {
            return null;
        }
        return matcher.search(keyword, getSnapshot().stalls(), dataDomain)
                .stream()
                .map(h -> h.doc().id())
                .collect(Collectors.toList());
    }

    public List<Long> matchIngredientIds(String keyword) {
        if (keyword == null || keyword.isBlank()) {
            return null;
        }
        return matcher.search(keyword, getSnapshot().ingredients(), null)
                .stream()
                .map(h -> h.doc().id())
                .collect(Collectors.toList());
    }

    public List<Long> matchAdditiveIds(String keyword) {
        if (keyword == null || keyword.isBlank()) {
            return null;
        }
        return matcher.search(keyword, getSnapshot().additives(), null)
                .stream()
                .map(h -> h.doc().id())
                .collect(Collectors.toList());
    }

    public List<Long> matchDrugConflictIds(String keyword) {
        if (keyword == null || keyword.isBlank()) {
            return null;
        }
        return matcher.search(keyword, getSnapshot().drugs(), null)
                .stream()
                .map(h -> h.doc().id())
                .collect(Collectors.toList());
    }

    public List<Long> matchHazardGuideIds(String keyword) {
        if (keyword == null || keyword.isBlank()) {
            return null;
        }
        return matcher.search(keyword, getSnapshot().guides(), null)
                .stream()
                .map(h -> h.doc().id())
                .collect(Collectors.toList());
    }

    /**
     * 通用搜索框实时联想接口：支持 dish / ingredient / inspection / knowledge / additive / drug / guide / rule
     */
    public List<SearchSuggestionVO> suggest(String scope, String query, String dataDomain, int limit) {
        if (query == null || query.isBlank()) {
            return List.of();
        }
        int safeLimit = Math.min(15, Math.max(1, limit));
        String normScope = scope == null ? "dish" : scope.trim().toLowerCase(Locale.ROOT);
        IndexSnapshot snap = getSnapshot();

        List<SmartSearchMatcher.MatchHit> combined = new ArrayList<>();
        switch (normScope) {
            case "ingredient" -> combined.addAll(matcher.search(query, snap.ingredients(), null));
            case "inspection" -> {
                combined.addAll(matcher.search(query, snap.stalls(), dataDomain));
                combined.addAll(matcher.search(query, snap.dishes(), dataDomain));
            }
            case "additive" -> combined.addAll(matcher.search(query, snap.additives(), null));
            case "drug" -> combined.addAll(matcher.search(query, snap.drugs(), null));
            case "guide" -> combined.addAll(matcher.search(query, snap.guides(), null));
            case "rule" -> combined.addAll(matcher.search(query, snap.rules(), null));
            case "knowledge" -> {
                combined.addAll(matcher.search(query, snap.additives(), null));
                combined.addAll(matcher.search(query, snap.drugs(), null));
                combined.addAll(matcher.search(query, snap.guides(), null));
                combined.addAll(matcher.search(query, snap.rules(), null));
            }
            default -> {
                // dish scope: 同时联想菜品、档口与常用成分，方便用户点选直达
                combined.addAll(matcher.search(query, snap.dishes(), dataDomain));
                combined.addAll(matcher.search(query, snap.stalls(), dataDomain));
                combined.addAll(matcher.search(query, snap.ingredients(), null));
            }
        }

        combined.sort((a, b) -> Integer.compare(b.score(), a.score()));

        List<SearchSuggestionVO> results = new ArrayList<>();
        Set<String> seenKeys = new LinkedHashSet<>();
        for (SmartSearchMatcher.MatchHit hit : combined) {
            SmartSearchMatcher.IndexedDoc d = hit.doc();
            String dedupKey = d.entityType() + ":" + d.primaryName();
            if (!seenKeys.add(dedupKey)) {
                continue;
            }
            results.add(SearchSuggestionVO.builder()
                    .id(d.id())
                    .entityType(d.entityType())
                    .label(d.primaryName())
                    .subLabel(d.subLabel())
                    .matchTag(hit.matchTag())
                    .fillValue(d.primaryName())
                    .extraBadge(d.extraBadge())
                    .dataDomain(d.dataDomain())
                    .build());
            if (results.size() >= safeLimit) {
                break;
            }
        }
        return results;
    }

    private IndexSnapshot getSnapshot() {
        long now = System.currentTimeMillis();
        IndexSnapshot current = this.cachedSnapshot;
        if (current != null && (now - snapshotLoadedAtMs) < SNAPSHOT_TTL_MS) {
            return current;
        }
        synchronized (this) {
            current = this.cachedSnapshot;
            if (current != null && (System.currentTimeMillis() - snapshotLoadedAtMs) < SNAPSHOT_TTL_MS) {
                return current;
            }
            IndexSnapshot rebuilt = buildSnapshot();
            this.cachedSnapshot = rebuilt;
            this.snapshotLoadedAtMs = System.currentTimeMillis();
            return rebuilt;
        }
    }

    private IndexSnapshot buildSnapshot() {
        List<CanteenStall> stallList = safeList(stallMapper != null ? stallMapper.selectList(null) : null);
        List<FoodIngredient> ingList = safeList(ingredientMapper != null ? ingredientMapper.selectList(null) : null);
        List<FoodDish> dishList = safeList(dishMapper != null ? dishMapper.selectList(null) : null);
        List<DishIngredientRelation> relList = safeList(relationMapper != null ? relationMapper.selectList(null) : null);

        Map<Long, CanteenStall> stallMap = new HashMap<>();
        for (CanteenStall s : stallList) {
            if (s.getId() != null) {
                stallMap.put(s.getId(), s);
            }
        }
        Map<Long, FoodIngredient> ingMap = new HashMap<>();
        for (FoodIngredient ing : ingList) {
            if (ing.getId() != null) {
                ingMap.put(ing.getId(), ing);
            }
        }

        // 建立菜品 -> 关联原料名称/E编码/临床标签汇总
        Map<Long, List<String>> dishIngTokens = new HashMap<>();
        for (DishIngredientRelation rel : relList) {
            if (rel.getDishId() == null || rel.getIngredientId() == null) {
                continue;
            }
            FoodIngredient ing = ingMap.get(rel.getIngredientId());
            if (ing == null) {
                continue;
            }
            List<String> list = dishIngTokens.computeIfAbsent(rel.getDishId(), k -> new ArrayList<>());
            if (ing.getName() != null) list.add(ing.getName());
            if (ing.getAdditiveENumber() != null && !ing.getAdditiveENumber().isBlank()) {
                list.add(ing.getAdditiveENumber());
            }
            if (ing.getClinicalTags() != null && !ing.getClinicalTags().isBlank()) {
                list.add(ing.getClinicalTags());
            }
        }

        List<SmartSearchMatcher.IndexedDoc> stallDocs = new ArrayList<>(stallList.size());
        for (CanteenStall s : stallList) {
            String sec = joinNonBlank(s.getCanteenName(), s.getManagerName(), s.getSafetyGrade());
            stallDocs.add(SmartSearchMatcher.IndexedDoc.of(
                    s.getId(),
                    "STALL",
                    s.getStallName(),
                    sec,
                    joinNonBlank("档口", s.getCanteenName()),
                    s.getSafetyGrade() != null ? s.getSafetyGrade() + "级" : "",
                    s.getDataDomain()
            ));
        }

        List<SmartSearchMatcher.IndexedDoc> ingDocs = new ArrayList<>(ingList.size());
        for (FoodIngredient ing : ingList) {
            String sec = joinNonBlank(
                    ing.getCategory(),
                    ing.getAdditiveENumber(),
                    ing.getAllergenCode(),
                    ing.getClinicalTags(),
                    ing.getDescription()
            );
            String badge = ing.getAdditiveENumber() != null && !ing.getAdditiveENumber().isBlank()
                    ? ing.getAdditiveENumber()
                    : (Integer.valueOf(1).equals(ing.getCommonAllergen()) ? "致敏原" : "");
            ingDocs.add(SmartSearchMatcher.IndexedDoc.of(
                    ing.getId(),
                    "INGREDIENT",
                    ing.getName(),
                    sec,
                    joinNonBlank("成分", ing.getCategory()),
                    badge,
                    ""
            ));
        }

        List<SmartSearchMatcher.IndexedDoc> dishDocs = new ArrayList<>(dishList.size());
        for (FoodDish d : dishList) {
            CanteenStall st = d.getStallId() != null ? stallMap.get(d.getStallId()) : null;
            List<String> ingTexts = dishIngTokens.getOrDefault(d.getId(), Collections.emptyList());
            String sec = joinNonBlank(
                    d.getCategory(),
                    d.getCookingMethod(),
                    st != null ? st.getStallName() : null,
                    st != null ? st.getCanteenName() : null,
                    String.join(" ", ingTexts)
            );
            String sub = st != null
                    ? joinNonBlank(st.getStallName(), d.getCategory())
                    : joinNonBlank("菜品", d.getCategory());
            dishDocs.add(SmartSearchMatcher.IndexedDoc.of(
                    d.getId(),
                    "DISH",
                    d.getDishName(),
                    sec,
                    sub,
                    "US".equalsIgnoreCase(d.getDataDomain()) ? "进口" : "中餐",
                    d.getDataDomain()
            ));
        }

        List<SmartSearchMatcher.IndexedDoc> additiveDocs = new ArrayList<>();
        if (additiveMapper != null) {
            for (FoodAdditiveStandard a : safeList(additiveMapper.selectList(null))) {
                String sec = joinNonBlank(
                        a.getEnName(), a.getENumber(), a.getCnsCode(), a.getInsCode(),
                        a.getFunctionalClass(), a.getHealthWarnings(), a.getGb2760MaxSummary()
                );
                additiveDocs.add(SmartSearchMatcher.IndexedDoc.of(
                        a.getId(),
                        "ADDITIVE",
                        a.getCnName(),
                        sec,
                        joinNonBlank("添加剂", a.getFunctionalClass()),
                        a.getENumber() != null ? a.getENumber() : (a.getRiskLevel() + "级"),
                        ""
                ));
            }
        }

        List<SmartSearchMatcher.IndexedDoc> drugDocs = new ArrayList<>();
        if (drugMapper != null) {
            for (DrugFoodConflict c : safeList(drugMapper.selectList(null))) {
                String sec = joinNonBlank(
                        c.getDrugCategory(), c.getFoodKeywords(), c.getMechanism(),
                        c.getDescription(), c.getRecommendation()
                );
                drugDocs.add(SmartSearchMatcher.IndexedDoc.of(
                        c.getId(),
                        "DRUG",
                        c.getDrugName(),
                        sec,
                        joinNonBlank("药食冲突", c.getFoodKeywords()),
                        c.getSeverity(),
                        ""
                ));
            }
        }

        List<SmartSearchMatcher.IndexedDoc> guideDocs = new ArrayList<>();
        if (guideMapper != null) {
            for (FoodHazardControlGuide g : safeList(guideMapper.selectList(null))) {
                String sec = joinNonBlank(
                        g.getHazardCategory(), g.getRiskAgent(), g.getTriggerKeywords(),
                        g.getHiddenCarriers(), g.getCcpControlMeasure(), g.getSourceStandard()
                );
                guideDocs.add(SmartSearchMatcher.IndexedDoc.of(
                        g.getId(),
                        "GUIDE",
                        g.getTitle(),
                        sec,
                        joinNonBlank(g.getHazardCategory(), g.getRiskAgent()),
                        g.getSeverity(),
                        ""
                ));
            }
        }

        List<SmartSearchMatcher.IndexedDoc> ruleDocs = new ArrayList<>();
        if (crossRuleMapper != null) {
            for (CrossHazardRule r : safeList(crossRuleMapper.selectList(null))) {
                FoodIngredient ingA = r.getIngredientAId() != null ? ingMap.get(r.getIngredientAId()) : null;
                FoodIngredient ingB = r.getIngredientBId() != null ? ingMap.get(r.getIngredientBId()) : null;
                String sec = joinNonBlank(
                        ingA != null ? ingA.getName() : null,
                        ingB != null ? ingB.getName() : null,
                        r.getRuleCategory(), r.getToxicologyMechanism(), r.getSourceStandard()
                );
                ruleDocs.add(SmartSearchMatcher.IndexedDoc.of(
                        r.getId(),
                        "RULE",
                        r.getRuleName(),
                        sec,
                        joinNonBlank("交叉规则", r.getRuleCategory()),
                        r.getHazardLevel(),
                        ""
                ));
            }
        }

        log.debug("已刷新通用智能检索索引: dishes={}, stalls={}, ingredients={}, additives={}, drugs={}, guides={}, rules={}",
                dishDocs.size(), stallDocs.size(), ingDocs.size(), additiveDocs.size(),
                drugDocs.size(), guideDocs.size(), ruleDocs.size());
        return new IndexSnapshot(dishDocs, stallDocs, ingDocs, additiveDocs, drugDocs, guideDocs, ruleDocs);
    }

    private static <T> List<T> safeList(List<T> list) {
        return list == null ? Collections.emptyList() : list;
    }

    private static String joinNonBlank(String... parts) {
        StringBuilder sb = new StringBuilder();
        for (String p : parts) {
            if (p != null && !p.isBlank()) {
                if (!sb.isEmpty()) {
                    sb.append(' ');
                }
                sb.append(p.trim());
            }
        }
        return sb.toString();
    }
}
