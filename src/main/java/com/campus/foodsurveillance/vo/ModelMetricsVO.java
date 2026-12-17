package com.campus.foodsurveillance.vo;

import io.swagger.v3.oas.annotations.media.Schema;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import java.util.List;
import java.util.Map;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@Schema(description = "机器学习与深度学习模型运行状态与性能指标")
public class ModelMetricsVO {

    @Schema(description = "模型算法标识", example = "MultimodalFTTransformer (Food + Inspection Dual-Engine)")
    private String modelName;

    @Schema(description = "模型权重版本", example = "2.0.0-PyTorch")
    private String version;

    @Schema(description = "技术架构与框架", example = "PyTorch + FastAPI (CUDA RTX 4060)")
    private String framework;

    @Schema(description = "测试集综合分类准确率", example = "0.9029")
    private Double accuracy;

    @Schema(description = "宏平均F1评估得分", example = "0.9074")
    private Double macroF1;

    @Schema(description = "宏平均ROC-AUC评估得分", example = "0.9858")
    private Double rocAuc;

    @Schema(description = "集成规模/Transformer层数", example = "3")
    private Integer nEstimators;

    @Schema(description = "真实权威数据集来源及样本量说明")
    private String datasetSource;

    @Schema(description = "特征全局注意力权重/重要性分布")
    private Map<String, Double> featureImportances;

    @Schema(description = "真实测试集分类混淆矩阵")
    private List<List<Integer>> confusionMatrix;

    @Schema(description = "深度学习各训练轮次收敛指标历史")
    private List<EpochMetricVO> trainingHistory;

    @Schema(description = "多模型横向对比基准结果 (RF / XGBoost / MLP / FT-Transformer)")
    private List<ModelBenchmarkVO> benchmarkComparisons;

    @Schema(description = "辅助多任务评估指标（NOVA 加工分级与 8 类过敏原多标签识别）")
    private Map<String, Object> auxTasks;

    @Schema(description = "跨城市餐饮巡检泛化验证指标 (NYC <-> Chicago)")
    private Map<String, Object> crossCityGeneralization;

    @Schema(description = "欧美包装食品与中餐菜谱/食物成分分域测试对比指标")
    private Map<String, Object> domainBreakdown;

    @Schema(description = "美方与中方物理隔离的独立 PyTorch 模型完整评估报告 (US / CN)")
    private Map<String, Object> domainModels;

    @Schema(description = "Guo (2017) 概率校准消融与 15-bin 可靠性图表数据")
    private Map<String, Object> calibration;

    @Schema(description = "Angelopoulos (2021) Split Class-Conditional 保形覆盖统计")
    private Map<String, Object> conformal;

    @Schema(description = "8类过敏原 Conformal Risk Control 召回保障指标")
    private Map<String, Object> allergenCrc;

    @Schema(description = "Gorishniy (2021) Sec. 5.3 注意力与置换重要性 Spearman 秩相关检验")
    private Map<String, Object> explainabilityValidation;

    @Schema(description = "SemEval-2025 分层条件危害指标 S_hier")
    private Map<String, Object> semevalHierarchical;

    @Schema(description = "Harkema ConText 双语否定作用域压力测试消融数据")
    private Map<String, Object> negationStressTest;

    @Schema(description = "预处理与多任务解耦消融实验记录")
    private Map<String, Object> ablationStudies;

    @Schema(description = "NYC+Chicago 巡检引擎概率校准指标")
    private Map<String, Object> inspectionCalibration;

    @Schema(description = "NYC+Chicago 巡检引擎保形覆盖指标")
    private Map<String, Object> inspectionConformal;

    @Schema(description = "双语预训练语义编码器信息 (MiniLM-L12-v2)")
    private Map<String, Object> semanticEncoder;

    @Schema(description = "FT-Transformer + XGBoost 异构集成融合指标")
    private Map<String, Object> ensembleFusion;

    @Schema(description = "巡检历史留出集的单模型准确率")
    private Double inspectionBaselineAccuracy;

    @Schema(description = "巡检历史留出集样本数")
    private Integer inspectionTestSamples;

    @Schema(description = "巡检端 FT-Transformer + XGBoost 异构集成融合指标")
    private Map<String, Object> inspectionEnsembleFusion;

    @Schema(description = "营养成分表 KV 结构化抽取与 BiGRU Layout Tagger 指标")
    private Map<String, Object> ocrKvMetrics;

    @Schema(description = "外部真实监管/召回/国标 B2760 盲审对照基线与升级结果")
    private Map<String, Object> externalAudit;
}
