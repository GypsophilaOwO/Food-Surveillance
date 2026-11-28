package com.campus.foodsurveillance.vo;

import io.swagger.v3.oas.annotations.media.Schema;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@Schema(description = "多模型横向对比基准结果")
public class ModelBenchmarkVO {

    @Schema(description = "模型名称", example = "MultimodalFTTransformer (PyTorch)")
    private String modelName;

    @Schema(description = "评测数据集域", example = "Open Food Facts (食品成分/添加剂)")
    private String datasetDomain;

    @Schema(description = "测试集准确率", example = "0.9029")
    private Double accuracy;

    @Schema(description = "宏平均F1值", example = "0.9074")
    private Double macroF1;

    @Schema(description = "宏平均ROC-AUC", example = "0.9858")
    private Double rocAuc;

    @Schema(description = "单样本平均推理延迟(ms)", example = "0.0476")
    private Double latencyMs;
}
