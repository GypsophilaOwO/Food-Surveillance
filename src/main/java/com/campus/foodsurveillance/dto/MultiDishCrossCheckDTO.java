package com.campus.foodsurveillance.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import lombok.Data;
import java.util.List;

@Data
@Schema(description = "跨食品同餐搭配交叉相克检测请求参数")
public class MultiDishCrossCheckDTO {

    @Schema(description = "同餐组合选购的食品ID列表 (至少包含2个食品ID)", example = "[3, 4]", requiredMode = Schema.RequiredMode.REQUIRED)
    private List<Long> dishIds;
}
