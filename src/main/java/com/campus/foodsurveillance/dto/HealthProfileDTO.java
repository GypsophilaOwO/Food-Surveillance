package com.campus.foodsurveillance.dto;

import com.fasterxml.jackson.annotation.JsonSetter;
import com.fasterxml.jackson.annotation.Nulls;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;
import lombok.Data;

@Data
@Schema(description = "消费者健康档案更新请求参数")
public class HealthProfileDTO {

    @Schema(description = "关联用户主键ID", example = "2", requiredMode = Schema.RequiredMode.REQUIRED)
    @NotNull(message = "用户ID不能为空")
    @Positive(message = "用户ID必须大于0")
    private Long userId;

    @Schema(description = "致敏原清单(逗号隔开)", example = "海鲜,花生,大豆,芒果")
    @Size(max = 500, message = "致敏原清单不能超过500个字符")
    @JsonSetter(nulls = Nulls.AS_EMPTY)
    private String allergens;

    @Schema(description = "慢性健康代谢指标", example = "高尿酸/痛风")
    @Size(max = 500, message = "慢性健康指标不能超过500个字符")
    @JsonSetter(nulls = Nulls.AS_EMPTY)
    private String chronicConditions;

    @Schema(description = "特异代谢特质", example = "乳糖不耐受")
    @Size(max = 500, message = "代谢特质不能超过500个字符")
    @JsonSetter(nulls = Nulls.AS_EMPTY)
    private String metabolicTraits;

    @Schema(description = "当前常用药物(逗号分隔)", example = "左氧氟沙星,卡托普利")
    @Size(max = 500, message = "常用药物不能超过500个字符")
    @JsonSetter(nulls = Nulls.AS_EMPTY)
    private String currentMedications;

    @Schema(description = "饮食偏好或防范要求", example = "低糖,低嘌呤,避免冷鲜")
    @Size(max = 255, message = "饮食偏好不能超过255个字符")
    @JsonSetter(nulls = Nulls.AS_EMPTY)
    private String dietaryPreference;

    @Schema(description = "紧急联系人姓名", example = "张先生(父亲)")
    @Size(max = 50, message = "紧急联系人姓名不能超过50个字符")
    @JsonSetter(nulls = Nulls.AS_EMPTY)
    private String emergencyContact;

    @Schema(description = "紧急联系人电话", example = "13811112222")
    @Size(max = 20, message = "紧急联系电话不能超过20个字符")
    @JsonSetter(nulls = Nulls.AS_EMPTY)
    private String emergencyPhone;
}
