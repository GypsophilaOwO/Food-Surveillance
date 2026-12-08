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
@Schema(description = "点餐实时预警命中的 NMPA 药物-食物相互作用明细")
public class DrugConflictMatchVO {

    @Schema(description = "冲突编号", example = "DFC0004")
    private String conflictCode;

    @Schema(description = "用户正在服用的药品名称", example = "卡托普利")
    private String drugName;

    @Schema(description = "药品临床分类", example = "心血管系统")
    private String drugCategory;

    @Schema(description = "本餐命中的关联食材或菜品", example = "菠菜")
    private String matchedFoodLabel;

    @Schema(description = "药理/代谢作用机制", example = "钾潴留")
    private String mechanism;

    @Schema(description = "风险等级 (HIGH/MEDIUM/LOW)", example = "MEDIUM")
    private String severity;

    @Schema(description = "临床风险描述")
    private String description;

    @Schema(description = "临床膳食与服药间隔建议")
    private String recommendation;

    @Schema(description = "NMPA 药品说明书/权威指南出处")
    private String sourceReference;
}
