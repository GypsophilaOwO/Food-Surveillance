package com.campus.foodsurveillance.ml;

import com.fasterxml.jackson.annotation.JsonProperty;
import lombok.Data;
import java.util.List;

/**
 * 决策树节点结构定义 (反序列化自 Python 导出的 JSON 模型)
 */
@Data
public class MlDecisionTreeNode {
    private boolean leaf;

    @JsonProperty("feature_idx")
    private Integer featureIdx;

    @JsonProperty("feature_name")
    private String featureName;

    private Double threshold;

    private MlDecisionTreeNode left;
    private MlDecisionTreeNode right;

    private Integer prediction;
    private List<Double> probabilities;

    /**
     * 单树前向推断
     */
    public List<Double> predictProbabilities(double[] features) {
        if (leaf) {
            return probabilities;
        }
        if (featureIdx != null && featureIdx < features.length) {
            if (features[featureIdx] <= threshold) {
                return left != null ? left.predictProbabilities(features) : probabilities;
            } else {
                return right != null ? right.predictProbabilities(features) : probabilities;
            }
        }
        return probabilities;
    }
}
