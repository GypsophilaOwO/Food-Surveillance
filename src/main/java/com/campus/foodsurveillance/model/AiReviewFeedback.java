package com.campus.foodsurveillance.model;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import io.swagger.v3.oas.annotations.media.Schema;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.io.Serializable;
import java.math.BigDecimal;
import java.time.LocalDateTime;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName("ai_review_feedback")
@Schema(description = "AI巡检结果人工复核与纠偏审计记录")
public class AiReviewFeedback implements Serializable {

    @TableId(type = IdType.AUTO)
    private Long id;

    @Schema(description = "关联巡检工单ID")
    private Long inspectionId;

    @Schema(description = "关联菜品ID")
    private Long dishId;

    @Schema(description = "关联档口ID")
    private Long stallId;

    @Schema(description = "AI原始预测等级")
    private String aiPredictedLevel;

    @Schema(description = "AI原始风险评分")
    private BigDecimal aiRiskScore;

    @Schema(description = "人工复核结论: ACCURATE / FALSE_POSITIVE / FALSE_NEGATIVE")
    private String humanVerdict;

    @Schema(description = "人工确认的实际风险等级")
    private String correctedLevel;

    @Schema(description = "复核与纠偏说明")
    private String reviewNote;

    @Schema(description = "复核人ID")
    private Long reviewerId;

    @Schema(description = "复核人名称")
    private String reviewerName;

    @Schema(description = "复核时间")
    private LocalDateTime createTime;
}
