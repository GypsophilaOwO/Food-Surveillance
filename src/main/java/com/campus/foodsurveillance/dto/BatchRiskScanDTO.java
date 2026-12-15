package com.campus.foodsurveillance.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import lombok.Data;

@Data
@Schema(description = "环境情景批量在售菜品风险排雷请求参数")
public class BatchRiskScanDTO {

    @Schema(description = "同一次建档及其重试使用相同编号，批量请求按菜品独立去重")
    @jakarta.validation.constraints.Size(max = 64)
    private String requestId;

    @Schema(description = "数据域筛选 (CN / US, 为空则全部)", example = "CN")
    private String dataDomain;

    @Schema(description = "指定档口ID (可选)", example = "1")
    private Long stallId;

    @Schema(description = "模拟现场环境温度(℃)", example = "32.0")
    @NotNull(message = "模拟温度不能为空")
    @Min(value = -25, message = "模拟温度不低于-25℃")
    @Max(value = 80, message = "模拟温度不高于80℃")
    private Double envTemp;

    @Schema(description = "模拟暴露存放时长(小时)", example = "4.0")
    @NotNull(message = "模拟存放时长不能为空")
    @Min(value = 0, message = "存放时长不能为负数")
    @Max(value = 72, message = "存放时长不超过72小时")
    private Double storageHours;

    @Schema(description = "最大扫描菜品数 (1-60, 默认24)", example = "24")
    private Integer maxDishes;

    @Schema(description = "是否对达到阈值的风险菜品自动生成待整改巡检工单", example = "false")
    private Boolean autoCreateWorkOrders;
}
