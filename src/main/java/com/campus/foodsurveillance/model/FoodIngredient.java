package com.campus.foodsurveillance.model;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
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
public class FoodIngredient {

    @TableId(type = IdType.AUTO)
    private Long id;

    /**
     * 成分/食材名称
     */
    private String name;

    /**
     * 成分类别: 原料蔬菜, 水产海鲜, 肉禽蛋类, 豆制品, 食品添加剂, 坚果谷物, 乳制品
     */
    private String category;

    /**
     * 基础隐患等级: 0-安全, 1-微敏, 2-需警惕, 3-高危
     */
    private Integer hazardLevel;

    /**
     * 嘌呤等级: LOW, MEDIUM, HIGH
     */
    private String purineLevel;

    /**
     * 升糖指数: LOW, MEDIUM, HIGH
     */
    private String glycemicIndex;

    /**
     * 是否属于常见易致敏原 (1: 是, 0: 否)
     */
    private Integer commonAllergen;

    /**
     * 毒理学/生化特征说明与每日允许摄入量(ADI)参考
     */
    private String description;
}
