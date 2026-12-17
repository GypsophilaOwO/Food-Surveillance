package com.campus.foodsurveillance.vo;

import com.campus.foodsurveillance.model.FoodHazardControlGuide;
import io.swagger.v3.oas.annotations.media.Schema;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import java.util.List;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@Schema(description = "食品安全检测与智能分析综合评估报告")
public class DishSafetyReportVO {

    // Only the inspection writer archives the exact input names. The public report omits this field.
    @com.fasterxml.jackson.annotation.JsonIgnore
    private InspectionEvidenceVO.RecipeInput recipeInput;

    @Schema(description = "建档回执编号，仅实际写入或复用已有记录后返回")
    private Long inspectionId;
    private String inspectionStatus;
    @Schema(description = "台账当前有效等级，人工复核后可能与原始模型预测不同")
    private String effectiveLevel;
    private Boolean deduplicated;

    @Schema(description = "食品菜品ID", example = "2")
    private Long dishId;

    @Schema(description = "食品名称", example = "菠菜烧豆干")
    private String dishName;

    @Schema(description = "所属餐饮商户名称", example = "川湘家常热炒档")
    private String stallName;

    @Schema(description = "配方原料总种类数", example = "2")
    private Integer ingredientCount;

    @Schema(description = "添加剂种类数", example = "0")
    private Integer additiveCount;

    @Schema(description = "是否包含生鲜冷拌原料", example = "false")
    private Boolean containsRaw;

    @Schema(description = "命中的成分交叉相克规则数", example = "1")
    private Integer crossRuleHitCount;

    @Schema(description = "命中的相克毒理生化冲突详情")
    private List<CrossHazardDetailVO> crossHazardDetails;

    @Schema(description = "关联命中的单食材天然毒素/致病菌后厨控制红线 (CCP)")
    private List<FoodHazardControlGuide> matchedHazardGuides;

    @Schema(description = "综合风险智能评估结果")
    private MlPredictionResultVO mlPrediction;

    @Schema(description = "综合安全防范与烹饪工艺改进建议", example = "【低度关注】基础合规，建议在食品标签或配料说明中提示特殊敏感体质消费者。")
    private String overallSuggestion;
}
