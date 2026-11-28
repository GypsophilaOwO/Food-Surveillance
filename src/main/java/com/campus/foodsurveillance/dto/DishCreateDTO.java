package com.campus.foodsurveillance.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.Valid;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;
import lombok.Data;
import java.math.BigDecimal;
import java.util.List;

@Data
@Schema(description = "创建食品菜品及配方成分请求参数")
public class DishCreateDTO {

    @Schema(description = "所属餐饮商户档口ID", example = "1", requiredMode = Schema.RequiredMode.REQUIRED)
    @NotNull(message = "商户档口ID不能为空")
    @Positive(message = "商户档口ID必须大于0")
    private Long stallId;

    @Schema(description = "食品名称", example = "秘制海虾烧豆腐", requiredMode = Schema.RequiredMode.REQUIRED)
    @NotBlank(message = "食品名称不能为空")
    @Size(max = 100, message = "食品名称不能超过100个字符")
    private String dishName;

    @Schema(description = "菜品分类 (热炒/凉拌菜/汤煲/面点主食/饮品等)", example = "热炒")
    private String category;

    @Schema(description = "售价 (元)", example = "16.00")
    @DecimalMin(value = "0.0", message = "售价不能小于0")
    private BigDecimal price;

    @Schema(description = "烹饪工艺 (爆炒/慢炖/凉拌/油炸/蒸煮等)", example = "爆炒")
    private String cookingMethod;

    @Schema(description = "建议出餐存放时限 (小时)", example = "3")
    @Min(value = 1, message = "建议存放时限至少为1小时")
    private Integer shelfLifeHours;

    @Schema(description = "保存环境要求", example = "保温>60℃")
    private String storageTemp;

    @Schema(description = "所属数据域分区 (CN:中方餐饮, US:美方OFF原生)", example = "CN")
    private String dataDomain;

    @Schema(description = "配方成分关联列表")
    @NotEmpty(message = "配方成分列表不能为空")
    @Valid
    private List<IngredientItem> ingredients;

    @Data
    @Schema(description = "配方原料成分项")
    public static class IngredientItem {
        @Schema(description = "成分库原料ID", example = "3", requiredMode = Schema.RequiredMode.REQUIRED)
        @NotNull(message = "配方成分ID不能为空")
        @Positive(message = "配方成分ID必须大于0")
        private Long ingredientId;

        @Schema(description = "投料配比说明", example = "主料(50%)")
        private String proportion;

        @Schema(description = "投料剂量 (mg或g)", example = "120.0")
        private BigDecimal dosageMg;

        @Schema(description = "是否属于生鲜未熟原料 (0:熟化, 1:生鲜冷拌)", example = "0")
        private Integer isRaw;
    }
}
