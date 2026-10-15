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
 * 用户/消费者个性化健康与代谢档案
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName("user_health_profile")
public class UserHealthProfile {

    @TableId(type = IdType.AUTO)
    private Long id;

    /**
     * 关联系统用户ID
     */
    private Long userId;

    /**
     * 已知过敏原，逗号分隔，如: 花生,海鲜,牛奶,大豆,鸡蛋,芒果,坚果
     */
    private String allergens;

    /**
     * 慢性健康/代谢隐患指标: 高尿酸/痛风,糖尿病,高血压,肾功能异常,高血脂
     */
    private String chronicConditions;

    /**
     * 代谢遗传特质: 乳糖不耐受,蚕豆病(G6PD缺乏症),麸质敏感(乳糜泻)
     */
    private String metabolicTraits;

    /**
     * 饮食偏好/禁忌: 低糖,低嘌呤,低盐,清淡,素食
     */
    private String dietaryPreference;

    /**
     * 紧急联系人姓名
     */
    private String emergencyContact;

    /**
     * 紧急联系人电话
     */
    private String emergencyPhone;

    private LocalDateTime updateTime;
}
