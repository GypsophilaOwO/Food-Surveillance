package com.campus.foodsurveillance.dto;

import lombok.Data;

@Data
public class HealthProfileDTO {
    private Long userId;
    private String allergens;          // 过敏原: 花生,海鲜,牛奶,芒果,鸡蛋
    private String chronicConditions;  // 慢性指标: 高尿酸/痛风,糖尿病,高血压
    private String metabolicTraits;    // 代谢特质: 乳糖不耐受,蚕豆病(G6PD缺乏症)
    private String dietaryPreference;  // 偏好: 低糖,低嘌呤,清淡
    private String emergencyContact;
    private String emergencyPhone;
}
