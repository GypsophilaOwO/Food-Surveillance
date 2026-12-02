package com.campus.foodsurveillance.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;
import lombok.Data;

/**
 * 发布食品安全风险预警通告请求 DTO（防实体直绑）
 */
@Data
@Schema(description = "发布食品安全风险预警通告请求参数")
public class BulletinPublishDTO {

    @Schema(description = "预警通告标题")
    @NotBlank(message = "通告标题不能为空")
    @Size(max = 150, message = "通告标题不能超过150个字符")
    private String title;

    @Schema(description = "预警等级 (INFO/WARNING/URGENT)", example = "WARNING")
    @NotBlank(message = "预警等级不能为空")
    @Pattern(regexp = "^(INFO|WARNING|URGENT)$", message = "预警等级只能为INFO、WARNING或URGENT")
    private String level;

    @Schema(description = "发布监管机构", example = "食品安全质量监管部")
    @Size(max = 50, message = "发布机构名称不能超过50个字符")
    private String publisher;

    @Schema(description = "通报详细内容")
    @NotBlank(message = "通告内容不能为空")
    @Size(max = 2000, message = "通告内容不能超过2000个字符")
    private String content;

    @Schema(description = "关联商户档口ID (全域通报则为null)")
    @Positive(message = "目标档口ID必须大于0")
    private Long targetStallId;
}
