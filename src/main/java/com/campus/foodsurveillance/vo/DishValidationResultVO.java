package com.campus.foodsurveillance.vo;

import com.campus.foodsurveillance.model.FoodHazardControlGuide;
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
@Schema(description = "菜品录入/编辑前实时完整性体检、防瞎填分级校验与营养自动估算结果")
public class DishValidationResultVO {

    @Schema(description = "是否通过全部红线硬性校验")
    private boolean valid;

    @Schema(description = "红线阻断错误列表（非空时禁止提交）")
    private List<String> hardErrors;

    @Schema(description = "黄线温和提醒列表（允许确认后提交）")
    private List<String> softWarnings;

    @Schema(description = "信息完整度评分 (0~100)")
    private int completenessScore;

    @Schema(description = "分项完整度检查清单")
    private List<Map<String, Object>> checklist;

    @Schema(description = "核验/自动估算后的 5 项定量营养参考值 (每100g)")
    private Map<String, Object> estimatedNutrition;

    @Schema(description = "配方命中的致敏原清单")
    private List<String> matchedAllergens;

    @Schema(description = "配方命中的临床与药食风控标签")
    private List<String> matchedClinicalTags;

    @Schema(description = "命中的后厨关键控制点 (CCP) 防控红线")
    private List<FoodHazardControlGuide> matchedCcpGuides;

    @Schema(description = "当前角色提交后的目标状态 (1:直接上架在售, 2:待监管审核)")
    private int targetStatusOnSave;

    @Schema(description = "目标状态说明")
    private String targetStatusLabel;
}
