package com.campus.foodsurveillance.model;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.LocalDateTime;

/**
 * 食品安全风险预警通告与通报
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName("early_warning_bulletin")
@Schema(description = "食品安全风险预警通告信息")
public class EarlyWarningBulletin {

    @Schema(description = "通告主键ID", example = "1")
    @TableId(type = IdType.AUTO)
    private Long id;

    @Schema(description = "预警通告标题", example = "【紧急警示】近期加强生鲜冷链与未充分熟化食品监管的通报")
    @NotBlank(message = "通告标题不能为空")
    @Size(max = 150, message = "通告标题不能超过150个字符")
    private String title;

    @Schema(description = "预警等级 (INFO:一般提示, WARNING:安全警示, URGENT:紧急通报)", example = "URGENT")
    @NotBlank(message = "预警等级不能为空")
    @Pattern(regexp = "^(INFO|WARNING|URGENT)$", message = "预警等级只能为INFO、WARNING或URGENT")
    private String level;

    @Schema(description = "发布监管机构", example = "食品安全质量监管部")
    @Size(max = 50, message = "发布机构名称不能超过50个字符")
    private String publisher;

    @Schema(description = "通报详细内容")
    @NotBlank(message = "通告内容不能为空")
    private String content;

    @Schema(description = "关联商户档口ID (全域通报则为null)", example = "3")
    private Long targetStallId;

    @Schema(description = "状态 (1:生效中, 0:已撤销/已解除)", example = "1")
    @jakarta.validation.constraints.Min(value = 0, message = "状态只能为0或1")
    @jakarta.validation.constraints.Max(value = 1, message = "状态只能为0或1")
    private Integer status;

    @Schema(description = "发布时间")
    private LocalDateTime createTime;
}
