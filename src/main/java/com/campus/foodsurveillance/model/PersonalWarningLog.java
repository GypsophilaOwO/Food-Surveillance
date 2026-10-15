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
 * 消费者饮食个性化食品安全预警记录
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName("personal_warning_log")
public class PersonalWarningLog {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long userId;

    /**
     * 摄入/选购菜品ID列表 (如: "1,3,5")
     */
    private String dishIds;

    /**
     * 菜品名称清单 (如: "菠菜炒鸡蛋, 海鲜紫菜汤")
     */
    private String dishNames;

    /**
     * 预警等级:
     * GREEN_SAFE(安全适宜)
     * YELLOW_CARE(轻度注意)
     * ORANGE_WARN(中度风险建议调整)
     * RED_DANGER(高度危险禁止摄入)
     */
    private String warningLevel;

    /**
     * 命中就餐者过敏原
     */
    private String matchedAllergens;

    /**
     * 跨菜品/单菜品成分交叉冲突清单 (JSON 描述)
     */
    private String matchedCrossHazards;

    /**
     * 专属个性化健康营养指导与避险建议
     */
    private String healthAdvice;

    private LocalDateTime createTime;
}
