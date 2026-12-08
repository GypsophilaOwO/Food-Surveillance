package com.campus.foodsurveillance.model;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import io.swagger.v3.oas.annotations.media.Schema;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * 高危食材天然毒素、食源性致病菌及 GB 7718 强制致敏原防控指南
 * 来源：FDA Bad Bug Book (2nd Ed.) · CFSA · GB 31654-2021 · GB 7718-2025
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName("food_hazard_control_guide")
@Schema(description = "高危食材天然毒素、致病菌及GB 7718致敏原防控指南")
public class FoodHazardControlGuide {

    @TableId(type = IdType.AUTO)
    private Long id;

    @Schema(description = "指南编码", example = "FHC_001")
    private String hazardCode;

    @Schema(description = "风险防控标题")
    private String title;

    @Schema(description = "分类 (天然毒素/食源性致病菌/生物胺与腐败/GB 7718 强制致敏原)")
    private String hazardCategory;

    @Schema(description = "致病因子/毒素/致敏物质")
    private String riskAgent;

    @Schema(description = "关联触发食材与菜品关键词(顿号分隔)")
    private String triggerKeywords;

    @Schema(description = "严重等级 (CRITICAL/HIGH/MEDIUM)")
    private String severity;

    @Schema(description = "高发诱因与危险工况")
    private String triggerCondition;

    @Schema(description = "典型临床症状与危害")
    private String clinicalSymptoms;

    @Schema(description = "后厨关键控制点(CCP)与消费防控红线")
    private String ccpControlMeasure;

    @Schema(description = "常见高发菜品或隐形载体食物")
    private String hiddenCarriers;

    @Schema(description = "权威法规标准与官方手册出处")
    private String sourceStandard;
}
