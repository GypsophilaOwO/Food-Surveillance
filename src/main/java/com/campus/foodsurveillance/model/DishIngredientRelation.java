package com.campus.foodsurveillance.model;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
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
public class DishIngredientRelation {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long dishId;

    private Long ingredientId;

    /**
     * 占比说明: 主料(40%), 辅料(15%), 调味添加(微量)
     */
    private String proportion;

    /**
     * 估算剂量/含量 (mg或g)
     */
    private BigDecimal dosageMg;

    /**
     * 是否未经高温熟化的生鲜/冷处理原料 (1: 是, 0: 否)
     */
    private Integer isRaw;
}
