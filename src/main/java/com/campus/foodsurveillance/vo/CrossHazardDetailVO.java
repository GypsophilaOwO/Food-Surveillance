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
@Schema(description = "成分交叉相克毒理反应明细")
public class CrossHazardDetailVO {

    @Schema(description = "规则名称", example = "高草酸与高钙食材直接混炒结石沉淀阻碍吸收")
    private String ruleName;

    @Schema(description = "前体成分A名称", example = "菠菜")
    private String ingredientAName;

    @Schema(description = "前体成分B名称", example = "豆腐/豆干")
    private String ingredientBName;

    @Schema(description = "相克危险级别 (LOW, MEDIUM, HIGH, CRITICAL)", example = "HIGH")
    private String hazardLevel;

    @Schema(description = "规则分类 (化学毒理/国标叠加/法规警示/膳食代谢)")
    private String ruleCategory;

    @Schema(description = "毒理反应生化机理及产物说明")
    private String toxicologyMechanism;

    @Schema(description = "人体可能产生的临床症状")
    private String symptoms;

    @Schema(description = "规避整改与烹饪工艺建议")
    private String preventiveMeasure;

    @Schema(description = "权威法规标准或科学评估出处")
    private String sourceStandard;
}
