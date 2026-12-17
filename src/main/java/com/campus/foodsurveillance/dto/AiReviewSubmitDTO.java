package com.campus.foodsurveillance.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import lombok.Data;

@Data
@Schema(description = "提交AI巡检结果人工复核与纠偏参数")
public class AiReviewSubmitDTO {

    @Schema(description = "每次新定案使用唯一操作号，重试保持不变")
    @NotBlank(message = "复核操作号不能为空")
    @jakarta.validation.constraints.Pattern(regexp = "[A-Za-z0-9_-]{8,80}", message = "复核操作号格式无效")
    private String requestId;

    @Schema(description = "打开本次巡检证据时返回的 reviewVersion")
    @NotBlank(message = "请重新打开巡检证据后复核")
    @jakarta.validation.constraints.Pattern(regexp = "[a-f0-9]{64}", message = "复核版本无效，请刷新后核对")
    private String expectedVersion;

    @Schema(description = "巡检记录ID", example = "1")
    @NotNull(message = "巡检记录ID不能为空")
    private Long inspectionId;

    @Schema(description = "人工复核结论: ACCURATE(确认判准) / FALSE_POSITIVE(误报偏严) / FALSE_NEGATIVE(漏报偏松)", example = "ACCURATE")
    @NotBlank(message = "复核结论不能为空")
    private String humanVerdict;

    @Schema(description = "人工确认的实际风险等级: SAFE / LOW_RISK / MEDIUM_RISK / HIGH_HAZARD", example = "HIGH_HAZARD")
    @NotBlank(message = "实际风险等级不能为空")
    private String correctedLevel;

    @Schema(description = "人工复核与现场核验备注", example = "现场留样与温控核查属实，确认AI预警准确")
    @jakarta.validation.constraints.Size(max = 500)
    private String reviewNote;

    @Schema(description = "是否同步联动原巡检工单状态与档口动态卫生分（误报自动豁免回分、漏报自动重开待整改；默认 true）", example = "true")
    private Boolean syncWorkOrder = true;
}
