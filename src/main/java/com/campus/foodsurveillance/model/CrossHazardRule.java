package com.campus.foodsurveillance.model;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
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
public class CrossHazardRule {

    @TableId(type = IdType.AUTO)
    private Long id;

    /**
     * 规则标题: 如 "富含仲胺海鲜与过量亚硝酸盐反应生成强致癌物亚硝胺"
     */
    private String ruleName;

    /**
     * 成分A ID
     */
    private Long ingredientAId;

    /**
     * 成分B ID
     */
    private Long ingredientBId;

    /**
     * 交叉危险严重度: LOW(轻微), MEDIUM(中度), HIGH(高度), CRITICAL(剧毒/严重过敏)
     */
    private String hazardLevel;

    /**
     * 毒理学反应机制及生化转化过程说明
     */
    private String toxicologyMechanism;

    /**
     * 人体可能产生的不适与临床症状
     */
    private String symptoms;

    /**
     * 预防、规避及加工处置建议 (如: 充分焯水、避免混炒、控制添加剂残留)
     */
    private String preventiveMeasure;
}
