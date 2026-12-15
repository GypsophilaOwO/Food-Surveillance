package com.campus.foodsurveillance.ml;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 机器学习输入特征向量 (13维标准特征)
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class MlFeatureVector {
    private Double ingredientCount;       // 0: ingredient_count
    private Double crossRuleHits;          // 1: cross_rule_hits
    private Double maxCrossSeverity;       // 2: max_cross_severity (0~4)
    private Double additiveCount;          // 3: additive_count
    private Double additiveStackIndex;     // 4: additive_stack_index
    private Double rawIngredientFlag;      // 5: raw_ingredient_flag (0/1)
    private Double storageTempRisk;        // 6: storage_temp_risk
    private Double stallHygieneScore;      // 7: stall_hygiene_score (60~100)
    private Double stallViolationCount;    // 8: stall_violation_count
    private Double userAllergenMatch;      // 9: user_allergen_match
    private Double userChronicConflict;    // 10: user_chronic_conflict
    private Double purineLoad;             // 11: purine_load
    private Double glycemicLoad;           // 12: glycemic_load

    // 菜品真实 5 项定量营养（可选，供 Python /predict/dish 精准推理使用，不影响 13 维基础向量）
    private Double energyKcal100g;
    private Double fat100g;
    private Double sugars100g;
    private Double proteins100g;
    private Double sodium100g;

    public double[] toArray() {
        return new double[]{
                ingredientCount != null ? ingredientCount : 0.0,
                crossRuleHits != null ? crossRuleHits : 0.0,
                maxCrossSeverity != null ? maxCrossSeverity : 0.0,
                additiveCount != null ? additiveCount : 0.0,
                additiveStackIndex != null ? additiveStackIndex : 0.0,
                rawIngredientFlag != null ? rawIngredientFlag : 0.0,
                storageTempRisk != null ? storageTempRisk : 0.0,
                stallHygieneScore != null ? stallHygieneScore : 95.0,
                stallViolationCount != null ? stallViolationCount : 0.0,
                userAllergenMatch != null ? userAllergenMatch : 0.0,
                userChronicConflict != null ? userChronicConflict : 0.0,
                purineLoad != null ? purineLoad : 20.0,
                glycemicLoad != null ? glycemicLoad : 30.0
        };
    }

    public Map<String, Double> toMap() {
        Map<String, Double> map = new LinkedHashMap<>();
        map.put("ingredient_count", ingredientCount);
        map.put("cross_rule_hits", crossRuleHits);
        map.put("max_cross_severity", maxCrossSeverity);
        map.put("additive_count", additiveCount);
        map.put("additive_stack_index", additiveStackIndex);
        map.put("raw_ingredient_flag", rawIngredientFlag);
        map.put("storage_temp_risk", storageTempRisk);
        map.put("stall_hygiene_score", stallHygieneScore);
        map.put("stall_violation_count", stallViolationCount);
        map.put("user_allergen_match", userAllergenMatch);
        map.put("user_chronic_conflict", userChronicConflict);
        map.put("purine_load", purineLoad);
        map.put("glycemic_load", glycemicLoad);
        return map;
    }
}
