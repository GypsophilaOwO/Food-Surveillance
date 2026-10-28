package com.campus.foodsurveillance.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import lombok.Data;

@Data
@Schema(description = "单食品成分交叉检测与温控监测请求参数")
public class DishCheckDTO {

    @Schema(description = "待检测的食品菜品ID", example = "2", requiredMode = Schema.RequiredMode.REQUIRED)
    private Long dishId;

    @Schema(description = "当前已出餐存放时长 (小时)", example = "1.5")
    private Double currentStorageHours;

    @Schema(description = "当前环境温度 (摄氏度)", example = "26.0")
    private Double currentEnvTemp;
}
