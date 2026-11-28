package com.campus.foodsurveillance.vo;

import io.swagger.v3.oas.annotations.media.Schema;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@Schema(description = "文本词元注意力可解释性权重")
public class TokenAttentionVO {

    @Schema(description = "模型关注的核心英文词元", example = "nitrite")
    private String token;

    @Schema(description = "对应的中文语义解释标签", example = "亚硝酸盐")
    private String zhHint;

    @Schema(description = "归一化注意力贡献权重 (0.0~1.0)", example = "0.342")
    private Double weight;
}
