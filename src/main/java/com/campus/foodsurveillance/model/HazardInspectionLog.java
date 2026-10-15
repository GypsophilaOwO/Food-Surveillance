package com.campus.foodsurveillance.model;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;
import java.time.LocalDateTime;

/**
 * 食品安全隐患智能检测与排查记录 (档口与菜品维度)
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName("hazard_inspection_log")
public class HazardInspectionLog {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long dishId;

    private Long stallId;

    /**
     * 命中的交叉规则列表详情 (JSON 存储)
     */
    private String detectedRules;

    /**
     * 综合风险评分 (0 ~ 100)
     */
    private BigDecimal compositeRiskScore;

    /**
     * 机器学习预测危险等级: SAFE, LOW_RISK, MEDIUM_RISK, HIGH_HAZARD
     */
    private String mlPredictedLevel;

    /**
     * 机器学习模型预测置信度 (0.0 ~ 1.0)
     */
    private BigDecimal mlConfidence;

    /**
     * 排查整改状态: PENDING(待整改), RECTIFIED(已整改), DISMISSED(已复核安全)
     */
    private String inspectionStatus;

    /**
     * 整改反馈说明
     */
    private String rectificationRemark;

    private LocalDateTime createTime;
}
