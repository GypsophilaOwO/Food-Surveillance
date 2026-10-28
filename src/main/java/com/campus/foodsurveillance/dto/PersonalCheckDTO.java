package com.campus.foodsurveillance.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import lombok.Data;
import java.util.List;

@Data
@Schema(description = "消费者个性化健康预警评估请求参数")
public class PersonalCheckDTO {

    @Schema(description = "消费者用户主键ID", example = "2", requiredMode = Schema.RequiredMode.REQUIRED)
    private Long userId;

    @Schema(description = "选购就餐的食品菜品ID列表", example = "[3, 1]", requiredMode = Schema.RequiredMode.REQUIRED)
    private List<Long> dishIds;
}
