package com.campus.foodsurveillance.model;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import io.swagger.v3.oas.annotations.media.Schema;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * 权威食品添加剂标准与毒理参考库
 * 融合数据来源：GB 2760-2024 (FoodAudit-AG) + Open Food Facts + EFSA OpenFoodTox 3.0
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName("food_additive_standard")
@Schema(description = "权威食品添加剂标准与毒理参考库(GB 2760/OFF/EFSA)")
public class FoodAdditiveStandard {

    @TableId(type = IdType.AUTO)
    private Long id;

    @Schema(description = "中文标准名称")
    private String cnName;

    @Schema(description = "英文标准名称")
    private String enName;

    @Schema(description = "中国编码 CNS")
    private String cnsCode;

    @Schema(description = "国际编码 INS")
    private String insCode;

    @Schema(description = "欧盟 E 编码")
    private String eNumber;

    @Schema(description = "化学文摘号 CAS")
    private String casNumber;

    @Schema(description = "功能分类")
    private String functionalClass;

    @Schema(description = "GB 2760 风险关注级 (A/B/C)")
    private String riskLevel;

    @Schema(description = "EFSA 过暴露风险 (high/moderate/no/unknown)")
    private String efsaOverexposure;

    @Schema(description = "EFSA OpenFoodTox 3.0 每日容许摄入量 ADI/TDI")
    private String efsaAdi;

    @Schema(description = "GB 2760-2024 允许食品分类条款数")
    private Integer gb2760ScopeCount;

    @Schema(description = "GB 2760-2024 典型使用限量摘录")
    private String gb2760MaxSummary;

    @Schema(description = "特殊人群健康警示")
    private String healthWarnings;

    @Schema(description = "数据融合权威来源")
    private String dataSources;
}
