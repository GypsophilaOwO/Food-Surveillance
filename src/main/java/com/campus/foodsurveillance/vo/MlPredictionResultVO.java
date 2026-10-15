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
public class MlPredictionResultVO {
    private String predictedLevel;       // SAFE, LOW_RISK, MEDIUM_RISK, HIGH_HAZARD
    private String levelDescription;    // 中文含义解释
    private Double confidence;          // 预测置信度
    private Double riskScore;           // 综合危险度得分 (0-100)
    private Map<String, Double> classProbabilities; // 各类别概率
    private Map<String, Double> featureVector;      // 输入特征向量展示
}
