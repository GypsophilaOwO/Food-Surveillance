package com.campus.foodsurveillance.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import lombok.Data;

import java.math.BigDecimal;

/**
 * 新增餐饮商户档口请求 DTO（隔离数据库主键与内部审计字段，防止 Mass Assignment）
 */
@Data
@Schema(description = "新增餐饮商户档口请求参数")
public class StallCreateDTO {

    @Schema(description = "所属餐饮中心/商圈/食堂名称", example = "第一学生食堂")
    @NotBlank(message = "餐饮中心名称不能为空")
    @Size(max = 100, message = "餐饮中心名称不能超过100个字符")
    private String canteenName;

    @Schema(description = "商户档口名称", example = "江南水乡瓦罐煨汤坊")
    @NotBlank(message = "档口名称不能为空")
    @Size(max = 100, message = "档口名称不能超过100个字符")
    private String stallName;

    @Schema(description = "负责人姓名", example = "徐师傅")
    @Size(max = 50, message = "负责人姓名不能超过50个字符")
    private String managerName;

    @Schema(description = "联系手机电话", example = "13900000010")
    @Pattern(regexp = "^$|^1[3-9]\\d{9}$", message = "联系电话格式不正确")
    private String contactPhone;

    @Schema(description = "卫生综合评分 (0~100)", example = "97.5")
    @DecimalMin(value = "0.0", message = "卫生评分不能小于0")
    @DecimalMax(value = "100.0", message = "卫生评分不能大于100")
    private BigDecimal hygieneScore;

    @Schema(description = "食品安全等级 (A/B/C)", example = "A")
    @Pattern(regexp = "^[ABC]$", message = "食品安全等级只能为A、B或C")
    private String safetyGrade;

    @Schema(description = "营业状态 (1:正常, 0:停业整顿)", example = "1")
    @Min(value = 0, message = "营业状态只能是0或1")
    @Max(value = 1, message = "营业状态只能是0或1")
    private Integer status;

    @Schema(description = "数据域分区 (CN/US)", example = "CN")
    @Pattern(regexp = "^$|^(CN|US|cn|us)$", message = "数据域只能为CN或US")
    private String dataDomain;
}
