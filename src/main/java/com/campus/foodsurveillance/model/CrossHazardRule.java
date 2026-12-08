package com.campus.foodsurveillance.model;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import io.swagger.v3.oas.annotations.media.Schema;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * 成分交叉检测危险规则库
 * 用于检测食材间配伍禁忌、毒理交叉反应、添加剂叠加效应
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName("cross_hazard_rule")
@Schema(description = "食品成分交叉相克与毒理反应规则库")
public class CrossHazardRule {

    @Schema(description = "规则主键ID", example = "1")
    @TableId(type = IdType.AUTO)
    private Long id;

    @Schema(description = "规则名称", example = "高草酸与高钙食材直接混炒结石沉淀阻碍吸收")
    private String ruleName;

    @Schema(description = "前体成分A ID", example = "1")
    private Long ingredientAId;

    @Schema(description = "前体成分B ID", example = "2")
    private Long ingredientBId;

    @Schema(description = "相克危险等级 (LOW, MEDIUM, HIGH, CRITICAL)", example = "HIGH")
    private String hazardLevel;

    @Schema(description = "规则分类 (化学毒理/国标叠加/法规警示/膳食代谢)", example = "化学毒理")
    private String ruleCategory;

    @Schema(description = "生化毒理学反应机制及产物转化说明")
    private String toxicologyMechanism;

    @Schema(description = "人体可能产生的临床症状与危害")
    private String symptoms;

    @Schema(description = "预防与烹饪加工处置建议 (如焯水、控制添加量)")
    private String preventiveMeasure;

    @Schema(description = "权威法规标准或科学评估出处")
    private String sourceStandard;

    @TableField(exist = false)
    @Schema(description = "成分A名称（查询装配）")
    private String ingredientAName;

    @TableField(exist = false)
    @Schema(description = "成分B名称（查询装配）")
    private String ingredientBName;
}
