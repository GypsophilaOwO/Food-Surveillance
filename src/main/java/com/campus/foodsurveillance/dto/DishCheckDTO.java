package com.campus.foodsurveillance.dto;

import lombok.Data;

@Data
public class DishCheckDTO {
    private Long dishId;
    private Double currentStorageHours; // 已存放时长(小时)
    private Double currentEnvTemp;       // 当前环境温度(摄氏度)
}
