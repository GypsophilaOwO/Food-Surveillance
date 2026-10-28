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
 * 餐饮商户与档口信息实体
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName("canteen_stall")
@Schema(description = "餐饮商户与档口信息")
public class CanteenStall {

    @Schema(description = "商户档口ID", example = "1")
    @TableId(type = IdType.AUTO)
    private Long id;

    @Schema(description = "所属餐饮中心/商圈/食堂名称", example = "中心美食餐饮街")
    private String canteenName;

    @Schema(description = "商户档口名称", example = "江南水乡瓦罐煨汤坊")
    private String stallName;

    @Schema(description = "负责人姓名", example = "徐师傅")
    private String managerName;

    @Schema(description = "联系手机电话", example = "13900000010")
    private String contactPhone;

    @Schema(description = "卫生综合评分 (0~100)", example = "97.5")
    private BigDecimal hygieneScore;

    @Schema(description = "食品安全等级 (A/B/C)", example = "A")
    private String safetyGrade;

    @Schema(description = "营业状态 (1:正常, 0:停业整顿)", example = "1")
    private Integer status;

    @Schema(description = "入驻建档时间")
    private LocalDateTime createTime;
}
