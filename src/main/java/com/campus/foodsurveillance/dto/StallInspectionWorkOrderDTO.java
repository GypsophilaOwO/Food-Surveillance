package com.campus.foodsurveillance.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.NotNull;
import lombok.Data;

import java.util.List;

@Data
@Schema(description = "将档口现场语义研判结果一键转派为整改巡检工单")
public class StallInspectionWorkOrderDTO {

    @Schema(description = "责任档口ID", example = "1")
    @NotNull(message = "责任档口ID不能为空")
    private Long stallId;

    @Schema(description = "关联在售菜品ID（可选；为空时自动匹配该档口菜品）", example = "4")
    private Long dishId;

    @Schema(description = "现场涉及菜品或场景名称", example = "干煸四季豆肉沫")
    private String dishName;

    @Schema(description = "现场温控/贮存环境描述", example = "常温备餐台")
    private String storageTemp;

    @Schema(description = "现场违规事实与检查描述", example = "扁豆四季豆未充分烧熟煮透且生熟砧板混用")
    private String violationText;

    @Schema(description = "AI预测风险等级 (SAFE / LOW_RISK / MEDIUM_RISK / HIGH_HAZARD)", example = "HIGH_HAZARD")
    private String predictedLevel;

    @Schema(description = "AI综合风险分 (0~100)", example = "86.5")
    @DecimalMin(value = "0.0")
    @DecimalMax(value = "100.0")
    private Double riskScore;

    @Schema(description = "AI预测置信度 (0.0~1.0)", example = "0.91")
    @DecimalMin(value = "0.0")
    @DecimalMax(value = "1.0")
    private Double confidence;

    @Schema(description = "外部危害语义探针识别分类（可选）", example = "非法添加/化学污染风险")
    private String externalHazardCategoryZh;

    @Schema(description = "命中的后厨CCP防控指南编码列表（可选）")
    private List<String> matchedGuideCodes;

    @Schema(description = "是否强制派发为待整改(PENDING)工单；默认 true", example = "true")
    private Boolean forcePending = true;
}
