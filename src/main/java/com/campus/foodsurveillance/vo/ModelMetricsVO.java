package com.campus.foodsurveillance.vo;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import java.util.Map;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class ModelMetricsVO {
    private String modelName;
    private String version;
    private String framework;
    private Double accuracy;
    private Double macroF1;
    private Integer nEstimators;
    private Map<String, Double> featureImportances;
}
