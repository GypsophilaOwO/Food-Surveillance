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
@TableName("sys_ai_policy_config")
@Schema(description = "AI智能风控策略实时热配置")
public class AiPolicyConfig implements Serializable {

    @TableId(type = IdType.INPUT)
    @Schema(description = "固定配置主键(1)")
    private Long id;

    @Schema(description = "策略模式: CAMPUS_STRICT / BALANCED / RELAXED_PILOT / CUSTOM")
    private String policyMode;

    @Schema(description = "自动签发URGENT紧急通告的风险分数线")
    private BigDecimal autoBulletinThreshold;

    @Schema(description = "巡检自动建档为PENDING待整改工单的风险分数线")
    private BigDecimal pendingOrderThreshold;

    @Schema(description = "低于该置信度自动标记需人工重点复核")
    private BigDecimal reviewConfidenceFloor;

    @Schema(description = "是否开启高危自动发布紧急通告(1开启, 0关闭)")
    private Integer autoBulletinEnabled;

    @Schema(description = "是否强制使用本地毒理规则引擎(0为AI优先自动降级, 1为强制规则引擎)")
    private Integer forceRuleFallback;

    @Schema(description = "批量情景排雷默认模拟温度(℃)")
    private BigDecimal defaultScanTemp;

    @Schema(description = "批量情景排雷默认存放时长(小时)")
    private BigDecimal defaultScanHours;

    @Schema(description = "最近修改管理员")
    private String updatedBy;

    @Schema(description = "最近更新时间")
    private LocalDateTime updateTime;
}
