package com.campus.foodsurveillance.model;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import io.swagger.v3.oas.annotations.media.Schema;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;

/**
 * 菜品与成分配方明细关联
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName("dish_ingredient_relation")
@Schema(description = "食品菜品与配方成分关联明细")
public class DishIngredientRelation {

    @Schema(description = "关联关系ID", example = "1")
    @TableId(type = IdType.AUTO)
    private Long id;

    @Schema(description = "关联食品菜品ID", example = "2")
    private Long dishId;

    @Schema(description = "关联食品成分ID", example = "1")
    private Long ingredientId;

    @Schema(description = "投料占比说明", example = "主料(50%)")
    private String proportion;

    @Schema(description = "估算剂量 (mg或g)", example = "150.0")
    private BigDecimal dosageMg;

    @Schema(description = "是否未经高温熟化的生鲜/冷处理原料 (1:是, 0:否)", example = "0")
    private Integer isRaw;
}
