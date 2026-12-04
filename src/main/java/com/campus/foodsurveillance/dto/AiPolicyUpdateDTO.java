package com.campus.foodsurveillance.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import lombok.Data;

import java.math.BigDecimal;

@Data
@Schema(description = "更新AI风控策略请求参数")
public class AiPolicyUpdateDTO {

    @Schema(description = "策略模式: CAMPUS_STRICT / BALANCED / RELAXED_PILOT / CUSTOM", example = "CAMPUS_STRICT")
    @NotBlank(message = "策略模式不能为空")
    private String policyMode;

    @Schema(description = "自动签发紧急通告风险分数线 (50-98)", example = "75.0")
    @NotNull(message = "紧急通告分数线不能为空")
    @DecimalMin(value = "50.0", message = "紧急通告分数线不低于50分")
    @DecimalMax(value = "98.0", message = "紧急通告分数线不高于98分")
    private BigDecimal autoBulletinThreshold;

    @Schema(description = "自动建档待整改工单风险分数线 (30-90)", example = "50.0")
    @NotNull(message = "待整改工单分数线不能为空")
    @DecimalMin(value = "30.0", message = "待整改工单分数线不低于30分")
    @DecimalMax(value = "90.0", message = "待整改工单分数线不高于90分")
    private BigDecimal pendingOrderThreshold;

    @Schema(description = "低置信度转人工复核下限 (0.50-0.95)", example = "0.82")
    @NotNull(message = "复核置信度下限不能为空")
    @DecimalMin(value = "0.50", message = "复核置信度下限不低于0.50")
    @DecimalMax(value = "0.95", message = "复核置信度下限不高于0.95")
    private BigDecimal reviewConfidenceFloor;

    @Schema(description = "是否开启高危自动发布紧急通告 (1开启, 0关闭)", example = "1")
    @NotNull(message = "自动通告开关不能为空")
    private Integer autoBulletinEnabled;

    @Schema(description = "是否强制使用本地毒理规则引擎 (0为AI优先, 1为强制本地规则)", example = "0")
    @NotNull(message = "引擎容灾开关不能为空")
    private Integer forceRuleFallback;

    @Schema(description = "批量排雷默认环境温度(℃)", example = "32.0")
    private BigDecimal defaultScanTemp;

    @Schema(description = "批量排雷默认存放时长(小时)", example = "4.0")
    private BigDecimal defaultScanHours;
}
