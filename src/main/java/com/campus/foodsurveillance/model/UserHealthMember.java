package com.campus.foodsurveillance.model;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import io.swagger.v3.oas.annotations.media.Schema;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.LocalDateTime;

/**
 * 同账号多成员/家庭关怀健康档案实体
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName("user_health_member")
@Schema(description = "同账号多成员/家庭关怀健康档案")
public class UserHealthMember {

    @Schema(description = "家庭成员健康档案主键ID", example = "1")
    @TableId(type = IdType.AUTO)
    private Long id;

    @Schema(description = "所属账号用户ID (sys_user.id)", example = "2")
    private Long ownerUserId;

    @Schema(description = "成员姓名或称呼", example = "张爸爸(心血管用药关怀)")
    private String memberName;

    @Schema(description = "成员关系 (本人/父母/配偶/子女/关怀对象)", example = "父母")
    private String relation;

    @Schema(description = "过敏原清单 (逗号分隔)")
    private String allergens;

    @Schema(description = "慢性代谢病指标 (逗号分隔)")
    private String chronicConditions;

    @Schema(description = "遗传与特异代谢特质")
    private String metabolicTraits;

    @Schema(description = "近期/长期服用药物 (NMPA 药食冲突联动)")
    private String currentMedications;

    @Schema(description = "饮食偏好与忌口要求")
    private String dietaryPreference;

    @Schema(description = "紧急联系人姓名")
    private String emergencyContact;

    @Schema(description = "紧急联系电话")
    private String emergencyPhone;

    @Schema(description = "最后更新时间")
    private LocalDateTime updateTime;
}
