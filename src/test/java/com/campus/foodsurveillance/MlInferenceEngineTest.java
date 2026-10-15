package com.campus.foodsurveillance;

import com.campus.foodsurveillance.ml.MlFeatureVector;
import com.campus.foodsurveillance.ml.MlInferenceEngine;
import com.campus.foodsurveillance.vo.MlPredictionResultVO;
import com.campus.foodsurveillance.vo.ModelMetricsVO;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

public class MlInferenceEngineTest {

    private MlInferenceEngine mlInferenceEngine;

    @BeforeEach
    public void setup() {
        mlInferenceEngine = new MlInferenceEngine();
        ReflectionTestUtils.setField(mlInferenceEngine, "modelPath", "models/food_hazard_model_weights.json");
        mlInferenceEngine.init();
    }

    @Test
    public void testModelMetrics() {
        ModelMetricsVO metrics = mlInferenceEngine.getModelMetrics();
        Assertions.assertNotNull(metrics, "模型指标不应为空");
        System.out.println("=== 机器学习模型加载成功 ===");
        System.out.println("模型名称: " + metrics.getModelName());
        System.out.println("准确率(Accuracy): " + (metrics.getAccuracy() * 100) + "%");
        System.out.println("宏F1值(Macro F1): " + (metrics.getMacroF1() * 100) + "%");
        System.out.println("决策树数量: " + metrics.getNEstimators());
        System.out.println("特征重要性Top3: " + metrics.getFeatureImportances());
    }

    @Test
    public void testPredictionSafe() {
        MlFeatureVector safeVector = MlFeatureVector.builder()
                .ingredientCount(3.0)
                .crossRuleHits(0.0)
                .maxCrossSeverity(0.0)
                .additiveCount(0.0)
                .additiveStackIndex(0.0)
                .rawIngredientFlag(0.0)
                .storageTempRisk(1.0)
                .stallHygieneScore(98.0)
                .stallViolationCount(0.0)
                .userAllergenMatch(0.0)
                .userChronicConflict(0.0)
                .purineLoad(15.0)
                .glycemicLoad(20.0)
                .build();

        MlPredictionResultVO result = mlInferenceEngine.predict(safeVector);
        Assertions.assertNotNull(result);
        System.out.println("【常规安全菜品预测结果】: " + result.getPredictedLevel() + " | 置信度: " + result.getConfidence());
        Assertions.assertEquals("SAFE", result.getPredictedLevel());
    }

    @Test
    public void testPredictionHighHazard() {
        MlFeatureVector hazardVector = MlFeatureVector.builder()
                .ingredientCount(8.0)
                .crossRuleHits(2.0)
                .maxCrossSeverity(3.0)
                .additiveCount(3.0)
                .additiveStackIndex(2.4)
                .rawIngredientFlag(1.0)
                .storageTempRisk(7.5)
                .stallHygieneScore(72.0)
                .stallViolationCount(2.0)
                .userAllergenMatch(1.0) // 命中过敏原
                .userChronicConflict(1.0)
                .purineLoad(65.0)
                .glycemicLoad(45.0)
                .build();

        MlPredictionResultVO result = mlInferenceEngine.predict(hazardVector);
        Assertions.assertNotNull(result);
        System.out.println("【高危隐患与过敏原碰撞预测结果】: " + result.getPredictedLevel() + " | 置信度: " + result.getConfidence());
        Assertions.assertEquals("HIGH_HAZARD", result.getPredictedLevel());
    }
}
