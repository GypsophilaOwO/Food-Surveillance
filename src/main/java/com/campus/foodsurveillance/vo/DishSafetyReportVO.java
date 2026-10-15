package com.campus.foodsurveillance.vo;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import java.util.List;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class DishSafetyReportVO {
    private Long dishId;
    private String dishName;
    private String stallName;
    private Integer ingredientCount;
    private Integer additiveCount;
    private Boolean containsRaw;
    private Integer crossRuleHitCount;
    private List<CrossHazardDetailVO> crossHazardDetails;
    private MlPredictionResultVO mlPrediction;
    private String overallSuggestion;
}
