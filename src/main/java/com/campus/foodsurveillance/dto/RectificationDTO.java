package com.campus.foodsurveillance.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;
import lombok.Data;

@Data
@Schema(description = "隐患整改反馈请求参数")
public class RectificationDTO {

    @NotNull(message = "巡检记录ID不能为空")
    @Positive(message = "巡检记录ID必须大于0")
    @Schema(description = "巡检记录ID", example = "1", requiredMode = Schema.RequiredMode.REQUIRED)
    private Long inspectionId;

    @NotNull(message = "处理状态不能为空")
    @Pattern(regexp = "^(SUBMITTED|RECTIFIED|REJECTED|DISMISSED)$", message = "状态只能为SUBMITTED、RECTIFIED、REJECTED或DISMISSED")
    @Schema(description = "处理状态 (STALL_STAFF 仅可提交 SUBMITTED；ADMIN 可复核 RECTIFIED/REJECTED/DISMISSED)", example = "SUBMITTED")
    private String status = "SUBMITTED";

    @Size(max = 500, message = "整改说明不能超过500个字符")
    @Schema(description = "整改说明", example = "已完成整改并复核")
    private String remark = "已完成配方整改与温控优化";
}
