package com.campus.foodsurveillance.model;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import io.swagger.v3.oas.annotations.media.Schema;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;
import java.time.LocalDateTime;

/**
 * 食品安全隐患智能检测与排查记录 (商户档口与菜品维度)
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName("hazard_inspection_log")
@Schema(description = "食品安全隐患智能巡检与整改排查记录")
public class HazardInspectionLog {

    @Schema(description = "巡检记录主键ID", example = "1")
    @TableId(type = IdType.AUTO)
    private Long id;

    @Schema(description = "关联食品菜品ID", example = "4")
    private Long dishId;

    @Schema(description = "责任餐饮商户档口ID", example = "1")
    private Long stallId;

    @com.fasterxml.jackson.annotation.JsonIgnore
    private String requestKey;
    @com.fasterxml.jackson.annotation.JsonIgnore
    private String inputHash;
    private String inspectionSource;
    @com.fasterxml.jackson.annotation.JsonIgnore
    private String inspectionEvidence;

    @Schema(description = "命中的相克毒理规则列表 (JSON结构化字符串)")
    private String detectedRules;

    @Schema(description = "综合风险量化评分 (0~100)", example = "92.50")
    private BigDecimal compositeRiskScore;

    @Schema(description = "AI预测危险等级 (SAFE, LOW_RISK, MEDIUM_RISK, HIGH_HAZARD)", example = "HIGH_HAZARD")
    private String mlPredictedLevel;

    @Schema(description = "AI预测模型置信度 (0.0~1.0)", example = "0.920")
    private BigDecimal mlConfidence;

    @Schema(description = "整改排查状态 (REVIEW_REQUIRED:待人工核验, PENDING:待整改, SUBMITTED:商户已提交待复核, RECTIFIED:复核通过已整改, REJECTED:复核驳回需重改, DISMISSED:已复核安全)", example = "PENDING")
    private String inspectionStatus;

    @Schema(description = "商户整改反馈或排查处置说明", example = "已完成配方整改与温控优化")
    private String rectificationRemark;

    @Schema(description = "巡检建档时间")
    private LocalDateTime createTime;
}
