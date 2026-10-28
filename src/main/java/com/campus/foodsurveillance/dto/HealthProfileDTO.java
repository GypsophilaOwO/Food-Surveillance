package com.campus.foodsurveillance.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import lombok.Data;

@Data
@Schema(description = "消费者健康档案更新请求参数")
public class HealthProfileDTO {

    @Schema(description = "关联用户主键ID", example = "2", requiredMode = Schema.RequiredMode.REQUIRED)
    private Long userId;

    @Schema(description = "致敏原清单(逗号隔开)", example = "海鲜,花生,大豆,芒果")
    private String allergens;

    @Schema(description = "慢性健康代谢指标", example = "高尿酸/痛风")
    private String chronicConditions;

    @Schema(description = "特异代谢特质", example = "乳糖不耐受")
    private String metabolicTraits;

    @Schema(description = "饮食偏好或防范要求", example = "低糖,低嘌呤,避免冷鲜")
    private String dietaryPreference;

    @Schema(description = "紧急联系人姓名", example = "张先生(父亲)")
    private String emergencyContact;

    @Schema(description = "紧急联系人电话", example = "13811112222")
    private String emergencyPhone;
}
