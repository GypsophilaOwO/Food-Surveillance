package com.campus.foodsurveillance.model;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * 成分/食材/添加剂库实体
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName("food_ingredient")
@Schema(description = "食品成分与添加剂特征库")
public class FoodIngredient {

    @Schema(description = "成分主键ID", example = "1")
    @TableId(type = IdType.AUTO)
    private Long id;

    @Schema(description = "成分/食材/添加剂名称", example = "山梨酸钾")
    @NotBlank(message = "成分名称不能为空")
    @Size(max = 100, message = "成分名称不能超过100个字符")
    private String name;

    @Schema(description = "成分大类 (原料蔬菜, 水产海鲜, 肉禽蛋类, 豆制品, 食品添加剂, 坚果谷物, 乳制品)", example = "食品添加剂")
    @NotBlank(message = "成分分类不能为空")
    @Size(max = 50, message = "成分分类不能超过50个字符")
    private String category;

    @Schema(description = "基础隐患等级 (0:安全, 1:微敏, 2:需警惕, 3:高危)", example = "1")
    @Min(value = 0, message = "隐患等级不能小于0")
    @Max(value = 3, message = "隐患等级不能大于3")
    private Integer hazardLevel;

    @Schema(description = "嘌呤等级 (LOW, MEDIUM, HIGH)", example = "LOW")
    @Pattern(regexp = "^(LOW|MEDIUM|HIGH)$", message = "嘌呤等级只能为LOW、MEDIUM或HIGH")
    private String purineLevel;

    @Schema(description = "升糖指数等级 (LOW, MEDIUM, HIGH)", example = "LOW")
    @Pattern(regexp = "^(LOW|MEDIUM|HIGH)$", message = "升糖等级只能为LOW、MEDIUM或HIGH")
    private String glycemicIndex;

    @Schema(description = "是否属于常见致敏原 (1:是, 0:否)", example = "0")
    @Min(value = 0, message = "常见致敏原标记只能为0或1")
    @Max(value = 1, message = "常见致敏原标记只能为0或1")
    private Integer commonAllergen;

    @Schema(description = "毒理生化机制说明与每日允许摄入量参考", example = "常用酸性防腐剂，过量叠加易对消化道粘膜产生刺激")
    @Size(max = 500, message = "成分说明不能超过500个字符")
    private String description;
}
