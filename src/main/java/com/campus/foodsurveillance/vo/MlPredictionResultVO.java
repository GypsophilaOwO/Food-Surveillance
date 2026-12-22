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
@Schema(description = "PyTorch 多模态深度学习预测结果")
public class MlPredictionResultVO {

    @Schema(description = "预测风险等级 (SAFE, LOW_RISK, MEDIUM_RISK, HIGH_HAZARD)", example = "LOW_RISK")
    private String predictedLevel;

    @Schema(description = "风险等级中文说明", example = "【低度关注】含微量添加剂或低度过敏风险，建议适量食用")
    private String levelDescription;

    @Schema(description = "模型预测置信度 (0.0~1.0)", example = "0.85")
    private Double confidence;

    @Schema(description = "综合危险度量化分 (0~100)", example = "44.4")
    private Double riskScore;

    @Schema(description = "各风险分类概率分布")
    private Map<String, Double> classProbabilities;

    @Schema(description = "输入的13维毒理特征向量")
    private Map<String, Double> featureVector;

    @Schema(description = "实际执行的深度学习模型架构", example = "MultimodalFTTransformer (PyTorch + Cross-Attention)")
    private String modelArchitecture;

    @Schema(description = "实际加载的分类模型文件组合摘要，或本地规则版本")
    private String modelVersion;

    @Schema(description = "本次触发复核的原因编码")
    private java.util.List<String> reviewReasons;

    @Schema(description = "现场巡检本次模型分支与证据状态")
    private InspectionAdvice reviewAdvice;

    @Schema(description = "现场评估生效的置信度复核线")
    private Double reviewConfidenceFloor;

    @Schema(description = "推理时生效的熵、高危概率及各等级保形阈值")
    private Map<String, Double> reviewThresholds;

    @Schema(description = "域路由器实际派发的数据域 (CN 或 US)", example = "CN")
    private String routedDomain;

    @Schema(description = "表格特征自注意力归因权重")
    private Map<String, Double> featureAttentions;

    @Schema(description = "文本流关注的高危词元注意力权重列表")
    private java.util.List<TokenAttentionVO> tokenAttentions;

    @Schema(description = "多标签深度学习预测的潜在过敏原概率分布")
    private Map<String, Double> predictedAllergens;

    @Schema(description = "预测 NOVA 食品超加工程度分级 (1:未加工 ~ 4:超加工)", example = "4")
    private Integer novaProcessingLevel;

    @Schema(description = "巡检关键高危违规概率 (0.0~1.0)", example = "0.78")
    private Double criticalProbability;

    @Schema(description = "FT 分支对最终等级的原始支持度")
    private Double rawConfidence;

    @Schema(description = "最优校准温度标量 T* (Guo et al., 2017)")
    private Double calibrationTemperature;

    @Schema(description = "归一化预测香农熵 (0.0~1.0)")
    private Double uncertaintyEntropy;

    @Schema(description = "Split Class-Conditional 保形预测风险集合 (Angelopoulos & Bates, 2021)")
    private java.util.List<String> predictionSet;

    @Schema(description = "不确定性超阈值或候选集合>1时触发人工复核 (CICLe / Conformal Deferral)")
    private Boolean needsHumanReview;

    @Schema(description = "多标签过敏原 Conformal Risk Control 概率阈值")
    private Double allergenCrcCutoff;

    @Schema(description = "ConText 否定作用域引擎安全豁免的声明列表")
    private java.util.List<String> negatedClaims;

    @Schema(description = "Baranyi 1994/2017 & Rosso CTMI 预测微生物生长动力学结果及时间曲线")
    private Map<String, Object> microbialKinetics;

    @Schema(description = "MiniLM 跨语种外部危害语义探针概率 (0.0~1.0)")
    private Double externalHazardProb;

    @Schema(description = "MiniLM 识别的外部食安危害类别标签")
    private String externalHazardCategory;

    @Schema(description = "MiniLM 识别的外部食安危害中文解释")
    private String externalHazardCategoryZh;

    @Schema(description = "异构集成融合权重 alpha (FT-Transformer 权重占比)")
    private Double ensembleAlphaFt;

    @Schema(description = "是否启用 MiniLM 双语预训练语义编码器")
    private Boolean semanticEncoderUsed;

    @Schema(description = "命中的后厨关键控制点(CCP)与国标防控红线指南")
    private java.util.List<com.campus.foodsurveillance.model.FoodHazardControlGuide> matchedCcpGuides;
}
