package com.campus.foodsurveillance.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Min;
import lombok.Data;

@Data
@Schema(description = "餐饮档口多模态深度巡检评估请求")
public class StallInspectionCheckDTO {

    @Schema(description = "档口ID（可选，用于关联档案）", example = "1")
    private Long stallId;

    @Schema(description = "关联菜品名称（可选）", example = "泰式生鲜三文鱼轻食沙拉")
    private String dishName;

    @Schema(description = "保存环境要求", example = "低温冷藏2-6℃")
    private String storageTemp;

    @Schema(description = "业态分类 (school_canteen_institution / restaurant_asian / cafe_bakery_drinks / fast_food_deli / restaurant_general)", example = "school_canteen_institution")
    private String facilityCategory = "school_canteen_institution";

    @Schema(description = "巡检类型 (routine_cycle / re_inspection / complaint / license_pre_open)", example = "routine_cycle")
    private String inspectionCategory = "routine_cycle";

    @Schema(description = "基础风险等级 (1高/2中/3低)", example = "1")
    @DecimalMin(value = "1.0", message = "基础风险等级最小为1")
    @DecimalMax(value = "3.0", message = "基础风险等级最大为3")
    private Double baselineRiskTier = 2.0;

    @Schema(description = "历史巡检次数", example = "3")
    @Min(value = 0, message = "历史巡检次数不能为负")
    private Double prevInspections = 2.0;

    @Schema(description = "历史高危/不通过次数", example = "1")
    @Min(value = 0, message = "历史高危次数不能为负")
    private Double prevHighRiskCount = 0.0;

    @Schema(description = "历史平均风险分 (0~100)", example = "24.0")
    @DecimalMin(value = "0.0")
    @DecimalMax(value = "100.0")
    private Double prevAvgRiskScore = 20.0;

    @Schema(description = "历史关键违规率 (0.0~1.0)", example = "0.25")
    @DecimalMin(value = "0.0")
    @DecimalMax(value = "1.0")
    private Double prevCriticalRate = 0.0;

    @Schema(description = "距上次巡检天数", example = "60")
    @Min(value = 0)
    private Double daysSinceLast = 90.0;

    @Schema(description = "现场巡检观察与违规情况描述（支持中英文）", example = "生鲜三文鱼未按要求低温冷藏，存在温控超时与交叉污染风险")
    private String violationText = "";
}
