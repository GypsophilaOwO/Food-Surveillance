package com.campus.foodsurveillance;

import com.campus.foodsurveillance.controller.MlInspectionController;
import com.campus.foodsurveillance.dto.StallInspectionCheckDTO;
import com.campus.foodsurveillance.ml.DlServiceClient;
import com.campus.foodsurveillance.ml.MlFeatureVector;
import com.campus.foodsurveillance.ml.MlInferenceEngine;
import com.campus.foodsurveillance.service.MlInspectionService;
import com.campus.foodsurveillance.vo.MlPredictionResultVO;
import com.campus.foodsurveillance.vo.ModelMetricsVO;
import com.campus.foodsurveillance.vo.TokenAttentionVO;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * PyTorch 多模态深度学习集成与离线降级单元测试
 */
class DlIntegrationTest {

    @Test
    @DisplayName("测试1：离线加载 dl_service/artifacts 真实 PyTorch 训练指标、对比基准与跨城市验证")
    void testOfflineDlMetricsArtifactsLoaded() {
        DlServiceClient disabledClient = new DlServiceClient(false, "http://localhost:8000", 500);
        MlInferenceEngine engine = new MlInferenceEngine(disabledClient);
        engine.init();

        ModelMetricsVO metrics = engine.getModelMetrics();
        assertNotNull(metrics);
        assertEquals("3.0.0-Scientific", metrics.getVersion());
        assertTrue(metrics.getAccuracy() > 0.88, "真实测试集准确率应大于 88%");
        assertNotNull(metrics.getBenchmarkComparisons());
        assertEquals(10, metrics.getBenchmarkComparisons().size(), "应包含 Food(5) + Inspection(5) 共 10 组基准对比");
        assertNotNull(metrics.getTrainingHistory());
        assertEquals(16, metrics.getTrainingHistory().size(), "应包含 16 个 Epoch 的收敛历史");
        assertNotNull(metrics.getConfusionMatrix());
        assertNotNull(metrics.getCrossCityGeneralization());
        assertTrue(metrics.getCrossCityGeneralization().containsKey("NYC_to_CHICAGO"));
        assertNotNull(metrics.getDomainModels(), "应包含美方 US 与中方 CN 两套物理隔离独立模型指标");
        assertTrue(metrics.getDomainModels().containsKey("US"));
        assertTrue(metrics.getDomainModels().containsKey("CN"));
        assertNotNull(metrics.getCalibration(), "应包含 Guo 2017 Temperature Scaling 校准结果");
        assertNotNull(metrics.getConformal(), "应包含 Angelopoulos 2021 保形覆盖统计");
        assertNotNull(metrics.getNegationStressTest(), "应包含 Harkema ConText 双语否定压力测试结果");
    }

    @Test
    @DisplayName("测试2：PyTorch 微服务不可用时自动平滑降级为本地规则与 RandomForest 推理")
    void testFallbackWhenDlServiceOffline() {
        DlServiceClient disabledClient = new DlServiceClient(false, "http://localhost:8000", 500);
        MlInferenceEngine engine = new MlInferenceEngine(disabledClient);
        engine.init();

        MlFeatureVector vec = MlFeatureVector.builder()
                .ingredientCount(3.0).crossRuleHits(1.0).maxCrossSeverity(3.0)
                .additiveCount(1.0).additiveStackIndex(1.0).rawIngredientFlag(0.0)
                .storageTempRisk(2.0).stallHygieneScore(90.0).stallViolationCount(1.0)
                .userAllergenMatch(0.0).userChronicConflict(0.0).purineLoad(30.0).glycemicLoad(25.0)
                .build();

        MlPredictionResultVO dishRes = engine.predictDish(
                "菠菜烧豆干", "热炒", List.of("菠菜", "豆腐"), vec, false, 1.5, 25.0, "爆炒", "CN");
        assertNotNull(dishRes);
        assertNotNull(dishRes.getPredictedLevel());
        assertEquals("CN", dishRes.getRoutedDomain());
        assertTrue(dishRes.getModelArchitecture().contains("Fallback"));

        MlPredictionResultVO usDishRes = engine.predictDish(
                "Aufschnitt's beef jerky bbq", "熟食肉禽", List.of("牛肉", "亚硝酸钠"), vec, false, 1.5, 25.0, "OFF-NOVA3", "US");
        assertNotNull(usDishRes);
        assertEquals("US", usDishRes.getRoutedDomain());

        StallInspectionCheckDTO inspDto = new StallInspectionCheckDTO();
        inspDto.setViolationText("发现生熟交叉污染及严重温控异常");
        inspDto.setPrevAvgRiskScore(30.0);
        MlPredictionResultVO inspRes = engine.predictStallInspection(inspDto);
        assertNotNull(inspRes);
        assertEquals("HIGH_HAZARD", inspRes.getPredictedLevel());
        assertTrue(inspRes.getRiskScore() >= 75);
        assertTrue(inspRes.getNeedsHumanReview());
        assertNull(inspRes.getCriticalProbability(), "离线规则没有经过模型校准的概率");
        assertNull(inspRes.getConfidence());
        assertNull(dishRes.getConfidence());
        assertTrue(dishRes.getNeedsHumanReview());
    }

    @Test
    @DisplayName("测试3：当 PyTorch 微服务在线时返回完整注意力权重与多标签过敏原并透传 Controller")
    void testLiveDlClientIntegrationAndControllerEndpoints() throws Exception {
        DlServiceClient mockClient = Mockito.mock(DlServiceClient.class);
        MlPredictionResultVO mockVo = MlPredictionResultVO.builder()
                .predictedLevel("HIGH_HAZARD")
                .riskScore(88.5)
                .confidence(0.94)
                .modelArchitecture("MultimodalFTTransformer (PyTorch + Cross-Attention)")
                .featureAttentions(Map.of("历史平均风险分", 0.42, "档口业态类别", 0.31))
                .tokenAttentions(List.of(TokenAttentionVO.builder().token("temperature").zhHint("温控指标").weight(0.55).build()))
                .predictedAllergens(Map.of("水产海鲜", 0.92))
                .novaProcessingLevel(4)
                .criticalProbability(0.89)
                .build();
        Mockito.when(mockClient.predictInspection(Mockito.any())).thenReturn(mockVo);
        Mockito.when(mockClient.checkHealth()).thenReturn(Map.of("status", "UP", "cudaAvailable", true));

        MlInferenceEngine engine = new MlInferenceEngine(mockClient);
        StallInspectionCheckDTO input = new StallInspectionCheckDTO();
        input.setViolationText("现场发现温度异常");
        MlPredictionResultVO out = engine.predictStallInspection(input);
        assertEquals("MultimodalFTTransformer (PyTorch + Cross-Attention)", out.getModelArchitecture());
        assertEquals(0.89, out.getCriticalProbability());
        assertEquals("temperature", out.getTokenAttentions().get(0).getToken());

        MlInspectionService mockService = Mockito.mock(MlInspectionService.class);
        Mockito.when(mockService.getDlServiceHealth()).thenReturn(Map.of("status", "UP", "cudaAvailable", true));
        Mockito.when(mockService.evaluateStallInspection(Mockito.any())).thenReturn(mockVo);

        MockMvc mockMvc = MockMvcBuilders.standaloneSetup(new MlInspectionController(mockService)).build();
        mockMvc.perform(get("/ml-inspection/dl-health"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.status").value("UP"));

        mockMvc.perform(post("/ml-inspection/evaluate-stall")
                        .contentType("application/json")
                        .content("{\"dishName\":\"三文鱼刺身\",\"violationText\":\"温控异常\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.predictedLevel").value("HIGH_HAZARD"))
                .andExpect(jsonPath("$.data.tokenAttentions[0].token").value("temperature"));
    }
}
