package com.campus.foodsurveillance.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;
import lombok.Data;
import java.util.List;

@Data
@Schema(description = "跨食品同餐搭配交叉相克检测请求参数")
public class MultiDishCrossCheckDTO {

    @Schema(description = "同餐组合选购的食品ID列表 (至少包含2个食品ID)", example = "[3, 4]", requiredMode = Schema.RequiredMode.REQUIRED)
    @NotEmpty(message = "菜品ID列表不能为空")
    @Size(min = 2, message = "跨菜品检测至少需要选择两个菜品")
    private List<@Positive(message = "菜品ID必须大于0") Long> dishIds;
}
