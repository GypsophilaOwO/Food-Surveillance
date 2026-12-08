package com.campus.foodsurveillance.model;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import io.swagger.v3.oas.annotations.media.Schema;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.LocalDateTime;

/**
 * 消费者饮食个性化食品安全预警记录
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName("personal_warning_log")
@Schema(description = "消费者饮食个性化食品安全预警日志")
public class PersonalWarningLog {

    @Schema(description = "预警流水记录主键ID", example = "1")
    @TableId(type = IdType.AUTO)
    private Long id;

    @Schema(description = "就餐消费者用户ID", example = "2")
    private Long userId;

    @Schema(description = "涉及食品菜品ID组 (逗号分隔)", example = "3,1")
    private String dishIds;

    @Schema(description = "涉及食品菜品名称组", example = "海鲜基围虾砂锅粥, 番茄炒鸡蛋")
    private String dishNames;

    @Schema(description = "预警响应级别 (GREEN_SAFE, YELLOW_CARE, ORANGE_WARN, RED_DANGER)", example = "RED_DANGER")
    private String warningLevel;

    @Schema(description = "命中的就餐者致敏原", example = "基围虾")
    private String matchedAllergens;

    @Schema(description = "成分交叉冲突清单 (JSON描述)")
    private String matchedCrossHazards;

    @Schema(description = "命中的 NMPA 药食相互作用详情 (JSON描述)")
    private String matchedDrugConflicts;

    @Schema(description = "专属健康防范建议与急救指导", example = "如不慎误食请立即使用抗过敏应急药物并迅速就医")
    private String healthAdvice;

    @Schema(description = "预警发生时间")
    private LocalDateTime createTime;
}
