package com.campus.foodsurveillance.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.PositiveOrZero;
import lombok.Data;

@Data
@Schema(description = "单食品成分交叉检测与温控监测请求参数")
public class DishCheckDTO {

    @Schema(description = "同一次建档及其重试使用相同编号，批量请求按菜品独立去重")
    @jakarta.validation.constraints.Size(max = 64)
    private String requestId;

    @Schema(description = "待检测的食品菜品ID", example = "2", requiredMode = Schema.RequiredMode.REQUIRED)
    @NotNull(message = "菜品ID不能为空")
    @Positive(message = "菜品ID必须大于0")
    private Long dishId;

    @Schema(description = "当前已出餐存放时长 (小时)", example = "1.5")
    @PositiveOrZero(message = "存放时长不能为负数")
    private Double currentStorageHours;

    @Schema(description = "当前环境温度 (摄氏度)", example = "26.0")
    private Double currentEnvTemp;
}
