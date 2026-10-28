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
    private String name;

    @Schema(description = "成分大类 (原料蔬菜, 水产海鲜, 肉禽蛋类, 豆制品, 食品添加剂, 坚果谷物, 乳制品)", example = "食品添加剂")
    private String category;

    @Schema(description = "基础隐患等级 (0:安全, 1:微敏, 2:需警惕, 3:高危)", example = "1")
    private Integer hazardLevel;

    @Schema(description = "嘌呤等级 (LOW, MEDIUM, HIGH)", example = "LOW")
    private String purineLevel;

    @Schema(description = "升糖指数等级 (LOW, MEDIUM, HIGH)", example = "LOW")
    private String glycemicIndex;

    @Schema(description = "是否属于常见致敏原 (1:是, 0:否)", example = "0")
    private Integer commonAllergen;

    @Schema(description = "毒理生化机制说明与每日允许摄入量参考", example = "常用酸性防腐剂，过量叠加易对消化道粘膜产生刺激")
    private String description;
}
