package com.campus.foodsurveillance.vo;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class CrossHazardDetailVO {
    private String ruleName;
    private String ingredientAName;
    private String ingredientBName;
    private String hazardLevel;          // LOW, MEDIUM, HIGH, CRITICAL
    private String toxicologyMechanism;  // 毒理反应生化机理
    private String symptoms;             // 临床不适症状
    private String preventiveMeasure;    // 规避整改建议
}
