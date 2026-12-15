package com.campus.foodsurveillance.service.impl;

import com.campus.foodsurveillance.model.FoodDish;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;

/** 按每 100 克档案值换算。总量不完整时，仍保留已知部分达到阈值的提醒。 */
record MealNutrition(Map<String, Object> summary, Map<Long, BigDecimal> portionGrams,
                     List<String> alerts, boolean incomplete) {

    private static int defaultGrams(FoodDish dish) {
        String method = dish.getCookingMethod() == null ? "" : dish.getCookingMethod();
        String category = dish.getCategory() == null ? "" : dish.getCategory();
        String description = method + " " + category;
        if (description.contains("预包装") || description.contains("预制即食")
                || description.contains("罐装") || description.contains("袋装") || description.contains("零食")) {
            return 100;
        }
        // 兼容未标注工艺和分类的旧进口商品档案。
        return method.isBlank() && category.isBlank() && "US".equalsIgnoreCase(dish.getDataDomain()) ? 100 : 200;
    }

    static MealNutrition estimate(List<FoodDish> dishes, int requestedCount, Map<Long, BigDecimal> overrides) {
        Map<Long, BigDecimal> grams = new LinkedHashMap<>();
        for (FoodDish dish : dishes) {
            grams.put(dish.getId(), overrides.getOrDefault(dish.getId(), BigDecimal.valueOf(defaultGrams(dish))));
        }

        Map<String, Object> summary = new LinkedHashMap<>();
        summary.put("dishCount", dishes.size());
        summary.put("basis", "按菜品档案每 100 克参考值和餐盘份量估算，缺少任一菜品的对应数值时该项合计显示未知。");
        summary.put("portionGrams", grams);
        List<String> alerts = new ArrayList<>();
        boolean incomplete = false;
        for (Nutrient nutrient : Nutrient.values()) {
            BigDecimal subtotal = BigDecimal.ZERO;
            int known = 0;
            for (FoodDish dish : dishes) {
                BigDecimal per100g = nutrient.read.apply(dish);
                if (per100g == null || per100g.signum() < 0) continue;
                known++;
                subtotal = subtotal.add(per100g.multiply(grams.get(dish.getId())).movePointLeft(2));
            }
            boolean complete = known == requestedCount;
            incomplete |= !complete;
            summary.put(nutrient.key, complete ? round(subtotal) : null);

            String scope = complete ? "本餐" : "已知部分";
            if (nutrient == Nutrient.SODIUM) {
                summary.put("sodiumNrvPercent", complete ? round(subtotal.movePointRight(2).divide(BigDecimal.valueOf(2000))) : null);
                if (subtotal.compareTo(BigDecimal.valueOf(1200)) >= 0) {
                    alerts.add("【定量控钠提醒】" + scope + "估算含钠 " + round(subtotal) + " mg，已达到平台提醒值 1200 mg。");
                }
            }
            if (nutrient == Nutrient.SUGAR && subtotal.compareTo(BigDecimal.valueOf(25)) >= 0) {
                alerts.add("【定量控糖提醒】" + scope + "估算总糖 " + round(subtotal) + " g，已达到平台提醒值 25 g。");
            }
        }
        summary.put("nutritionAlerts", alerts);
        return new MealNutrition(summary, grams, alerts, incomplete);
    }

    private static BigDecimal round(BigDecimal value) {
        return value.setScale(1, RoundingMode.HALF_UP);
    }

    private enum Nutrient {
        ENERGY("totalKcal", FoodDish::getEnergyKcal),
        PROTEIN("totalProteinG", FoodDish::getProteinG),
        FAT("totalFatG", FoodDish::getFatG),
        SODIUM("totalSodiumMg", FoodDish::getSodiumMg),
        SUGAR("totalSugarG", FoodDish::getSugarG);

        final String key;
        final Function<FoodDish, BigDecimal> read;

        Nutrient(String key, Function<FoodDish, BigDecimal> read) {
            this.key = key;
            this.read = read;
        }
    }
}
