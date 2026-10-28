package com.campus.foodsurveillance.vo;

import io.swagger.v3.oas.annotations.media.Schema;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import java.util.Map;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@Schema(description = "机器学习模型运行状态与性能指标")
public class ModelMetricsVO {

    @Schema(description = "模型算法标识", example = "FoodHazardRandomForestClassifier")
    private String modelName;

    @Schema(description = "模型权重版本", example = "1.0.0")
    private String version;

    @Schema(description = "技术架构与框架", example = "Scikit-Learn + Java Native Inference Engine")
    private String framework;

    @Schema(description = "测试集综合分类准确率", example = "0.8754")
    private Double accuracy;

    @Schema(description = "宏平均F1评估得分", example = "0.8217")
    private Double macroF1;

    @Schema(description = "决策树集成总数", example = "30")
    private Integer nEstimators;

    @Schema(description = "13维食品毒理特征重要性贡献度分布")
    private Map<String, Double> featureImportances;
}
