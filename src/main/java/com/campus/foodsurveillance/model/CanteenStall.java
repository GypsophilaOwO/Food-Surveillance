package com.campus.foodsurveillance.model;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;
import java.time.LocalDateTime;

/**
 * 食堂档口信息实体
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName("canteen_stall")
public class CanteenStall {

    @TableId(type = IdType.AUTO)
    private Long id;

    private String canteenName;

    private String stallName;

    private String managerName;

    private String contactPhone;

    /**
     * 卫生巡检综合评分 (0 ~ 100)
     */
    private BigDecimal hygieneScore;

    /**
     * 安全信誉等级: A, B, C
     */
    private String safetyGrade;

    /**
     * 状态: 1-营业正常, 0-停业整顿
     */
    private Integer status;

    private LocalDateTime createTime;
}
