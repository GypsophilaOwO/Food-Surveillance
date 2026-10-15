package com.campus.foodsurveillance.model;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;
import java.time.LocalDateTime;

/**
 * 食堂菜品/食品实体
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName("food_dish")
public class FoodDish {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long stallId;

    private String dishName;

    /**
     * 菜品分类: 热炒, 凉拌菜, 汤煲, 面点主食, 饮品甜点
     */
    private String category;

    private BigDecimal price;

    /**
     * 烹饪工艺: 爆炒, 慢炖, 清蒸, 凉拌, 油炸, 卤制
     */
    private String cookingMethod;

    /**
     * 成品建议最长存放时限(小时)
     */
    private Integer shelfLifeHours;

    /**
     * 储存环境条件: 常温干燥, 恒温热藏(>60℃), 低温冷藏(2-6℃)
     */
    private String storageTemp;

    /**
     * 状态: 1-正常在售, 0-已下架/整顿
     */
    private Integer status;

    private LocalDateTime createTime;
}
