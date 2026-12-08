package com.campus.foodsurveillance.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import lombok.Data;
import java.util.List;

@Data
@Schema(description = "消费者个性化健康预警评估请求参数")
public class PersonalCheckDTO {

    @Schema(description = "消费者用户主键ID", example = "2", requiredMode = Schema.RequiredMode.REQUIRED)
    @NotNull(message = "用户ID不能为空")
    @Positive(message = "用户ID必须大于0")
    private Long userId;

    @Schema(description = "可选：同账号下的家庭成员/关怀对象档案ID（传入时按该成员健康档案评估）")
    @Positive(message = "成员档案ID必须大于0")
    private Long memberId;

    @Schema(description = "选购就餐的食品菜品ID列表", example = "[3, 1]", requiredMode = Schema.RequiredMode.REQUIRED)
    @NotEmpty(message = "选购菜品列表不能为空")
    private List<@NotNull(message = "菜品ID不能为空") @Positive(message = "菜品ID必须大于0") Long> dishIds;
}
