package com.campus.foodsurveillance.model;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.LocalDateTime;

/**
 * 食品安全风险预警通告与通报
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName("early_warning_bulletin")
public class EarlyWarningBulletin {

    @TableId(type = IdType.AUTO)
    private Long id;

    private String title;

    /**
     * 预警通报等级: INFO(一般提示), WARNING(安全警示), URGENT(紧急通报)
     */
    private String level;

    private String publisher;

    private String content;

    /**
     * 关联档口/商户ID (若为全局通报则可为null)
     */
    private Long targetStallId;

    /**
     * 状态: 1-生效中, 0-已解除
     */
    private Integer status;

    private LocalDateTime createTime;
}
