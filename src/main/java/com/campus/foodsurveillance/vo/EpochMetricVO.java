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
@Schema(description = "深度学习单轮次(Epoch)训练与验证收敛指标")
public class EpochMetricVO {

    @Schema(description = "训练轮次", example = "1")
    private Integer epoch;

    @Schema(description = "训练集损失", example = "0.8957")
    private Double trainLoss;

    @Schema(description = "验证集损失", example = "0.1766")
    private Double valLoss;

    @Schema(description = "验证集准确率", example = "0.8531")
    private Double valAccuracy;

    @Schema(description = "验证集宏平均F1", example = "0.8580")
    private Double valF1;
}
