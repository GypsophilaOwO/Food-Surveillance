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
 * NMPA 临床药物-食物相互作用知识库
 * 来源：NMPA 药品说明书 + 中国临床药学专家共识
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName("drug_food_conflict")
@Schema(description = "NMPA 临床药物与食物相互作用规则")
public class DrugFoodConflict {

    @TableId(type = IdType.AUTO)
    private Long id;

    @Schema(description = "冲突编号", example = "DFC0001")
    private String conflictCode;

    @Schema(description = "常用药品通用名", example = "氨氯地平")
    private String drugName;

    @Schema(description = "药品临床系统分类", example = "心血管系统")
    private String drugCategory;

    @Schema(description = "触发食物与配料关键词")
    private String foodKeywords;

    @Schema(description = "药理/代谢作用机制", example = "CYP3A4 抑制")
    private String mechanism;

    @Schema(description = "严重程度 (HIGH/MEDIUM/LOW)")
    private String severity;

    @Schema(description = "相互作用风险描述")
    private String description;

    @Schema(description = "临床用药与膳食建议")
    private String recommendation;

    @Schema(description = "NMPA 药品说明书/权威指南来源")
    private String sourceReference;
}
