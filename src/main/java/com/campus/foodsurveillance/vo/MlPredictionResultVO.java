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
@Schema(description = "机器学习随机森林预测结果")
public class MlPredictionResultVO {

    @Schema(description = "预测风险等级 (SAFE, LOW_RISK, MEDIUM_RISK, HIGH_HAZARD)", example = "LOW_RISK")
    private String predictedLevel;

    @Schema(description = "风险等级中文说明", example = "【低度关注】含微量添加剂或低度过敏风险，建议适量食用")
    private String levelDescription;

    @Schema(description = "模型预测置信度 (0.0~1.0)", example = "0.85")
    private Double confidence;

    @Schema(description = "综合危险度量化分 (0~100)", example = "44.4")
    private Double riskScore;

    @Schema(description = "决策森林各分类软投票概率分布")
    private Map<String, Double> classProbabilities;

    @Schema(description = "输入的13维毒理特征向量")
    private Map<String, Double> featureVector;
}
