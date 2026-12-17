package com.campus.foodsurveillance.dto;

import com.fasterxml.jackson.annotation.JsonSetter;
import com.fasterxml.jackson.annotation.Nulls;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;
import lombok.Data;

@Data
@Schema(description = "同账号多成员/家庭关怀健康档案新增或更新参数")
public class HealthMemberDTO {

    @Schema(description = "成员档案ID (更新时传入，新增留空)")
    @Positive(message = "成员档案ID必须大于0")
    private Long id;

    @Schema(description = "所属账号用户ID (不传时默认取当前登录用户)")
    @Positive(message = "所属用户ID必须大于0")
    private Long ownerUserId;

    @Schema(description = "成员姓名/称呼", example = "张爸爸")
    @NotBlank(message = "成员姓名或称呼不能为空")
    @Size(max = 50, message = "成员称呼不能超过50个字符")
    private String memberName;

    @Schema(description = "关系 (父母/配偶/子女/本人/关怀对象)", example = "父母")
    @Size(max = 30, message = "成员关系不能超过30个字符")
    private String relation;

    @Size(max = 255, message = "致敏原清单不能超过255个字符")
    @JsonSetter(nulls = Nulls.AS_EMPTY)
    private String allergens;

    @Size(max = 255, message = "慢性健康指标不能超过255个字符")
    @JsonSetter(nulls = Nulls.AS_EMPTY)
    private String chronicConditions;

    @Size(max = 255, message = "代谢特质不能超过255个字符")
    @JsonSetter(nulls = Nulls.AS_EMPTY)
    private String metabolicTraits;

    @Size(max = 500, message = "常用药物不能超过500个字符")
    @JsonSetter(nulls = Nulls.AS_EMPTY)
    private String currentMedications;

    @Size(max = 255, message = "饮食偏好不能超过255个字符")
    @JsonSetter(nulls = Nulls.AS_EMPTY)
    private String dietaryPreference;

    @Size(max = 50, message = "紧急联系人姓名不能超过50个字符")
    @JsonSetter(nulls = Nulls.AS_EMPTY)
    private String emergencyContact;

    @Size(max = 20, message = "紧急联系电话不能超过20个字符")
    @JsonSetter(nulls = Nulls.AS_EMPTY)
    private String emergencyPhone;
}
