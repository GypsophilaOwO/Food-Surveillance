package com.campus.foodsurveillance.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import lombok.Data;

@Data
@Schema(description = "同账号多成员/家庭关怀健康档案新增或更新参数")
public class HealthMemberDTO {

    @Schema(description = "成员档案ID (更新时传入，新增留空)")
    private Long id;

    @Schema(description = "所属账号用户ID (不传时默认取当前登录用户)")
    private Long ownerUserId;

    @Schema(description = "成员姓名/称呼", example = "张爸爸")
    @NotBlank(message = "成员姓名或称呼不能为空")
    @Size(max = 50, message = "成员称呼不能超过50个字符")
    private String memberName;

    @Schema(description = "关系 (父母/配偶/子女/本人/关怀对象)", example = "父母")
    @Size(max = 30, message = "成员关系不能超过30个字符")
    private String relation;

    @Size(max = 255)
    private String allergens;

    @Size(max = 255)
    private String chronicConditions;

    @Size(max = 255)
    private String metabolicTraits;

    @Size(max = 500)
    private String currentMedications;

    @Size(max = 255)
    private String dietaryPreference;

    @Size(max = 50)
    private String emergencyContact;

    @Size(max = 20)
    private String emergencyPhone;
}
