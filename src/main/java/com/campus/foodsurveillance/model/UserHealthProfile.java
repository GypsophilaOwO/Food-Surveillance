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
 * 消费者个性化健康与代谢档案
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName("user_health_profile")
@Schema(description = "消费者个性化健康档案信息")
public class UserHealthProfile {

    @Schema(description = "健康档案主键ID", example = "1")
    @TableId(type = IdType.AUTO)
    private Long id;

    @Schema(description = "关联系统用户ID", example = "2")
    private Long userId;

    @Schema(description = "已知致敏原列表(逗号分隔)", example = "海鲜,花生,大豆,芒果")
    private String allergens;

    @Schema(description = "慢性健康/代谢病指标", example = "高尿酸/痛风")
    private String chronicConditions;

    @Schema(description = "代谢遗传特质 (乳糖不耐受, 蚕豆病G6PD缺乏症等)", example = "乳糖不耐受")
    private String metabolicTraits;

    @Schema(description = "当前常用药物(逗号分隔，用于联动NMPA药食冲突实时预警)", example = "左氧氟沙星,卡托普利")
    private String currentMedications;

    @Schema(description = "饮食偏好或禁忌要求", example = "低糖,低嘌呤,避免冷鲜")
    private String dietaryPreference;

    @Schema(description = "紧急联系人姓名", example = "张先生(父亲)")
    private String emergencyContact;

    @Schema(description = "紧急联系人联络电话", example = "13811112222")
    private String emergencyPhone;

    @Schema(description = "档案更新时间")
    private LocalDateTime updateTime;
}
