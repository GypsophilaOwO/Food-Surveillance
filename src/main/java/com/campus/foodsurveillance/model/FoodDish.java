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
import java.time.LocalDateTime;

/**
 * 食品菜品档案实体
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName("food_dish")
@Schema(description = "食品菜品档案信息")
public class FoodDish {

    @Schema(description = "食品菜品ID", example = "2")
    @TableId(type = IdType.AUTO)
    private Long id;

    @Schema(description = "所属餐饮商户档口ID", example = "1")
    private Long stallId;

    @Schema(description = "食品名称", example = "菠菜烧豆干")
    private String dishName;

    @Schema(description = "菜品分类 (热炒, 凉拌菜, 汤煲, 面点主食, 饮品, 预制即食)", example = "热炒")
    private String category;

    @Schema(description = "售价 (元)", example = "7.50")
    private BigDecimal price;

    @Schema(description = "烹饪工艺 (爆炒, 慢炖, 凉拌, 油炸, 蒸煮, 烘烤)", example = "爆炒")
    private String cookingMethod;

    @Schema(description = "建议出餐存放时限 (小时)", example = "4")
    private Integer shelfLifeHours;

    @Schema(description = "保存环境要求 (常温, 低温冷藏2-6℃, 恒温热藏>60℃)", example = "常温")
    private String storageTemp;

    @Schema(description = "状态 (1:在售, 0:下架整顿)", example = "1")
    private Integer status;

    @Schema(description = "数据域分区 (CN:中方餐饮, US:美方OFF原生食品)", example = "CN")
    private String dataDomain;

    @Schema(description = "参考热量 (kcal/100g)", example = "118.0")
    private BigDecimal energyKcal;

    @Schema(description = "参考蛋白质 (g/100g)", example = "6.2")
    private BigDecimal proteinG;

    @Schema(description = "参考脂肪 (g/100g)", example = "7.8")
    private BigDecimal fatG;

    @Schema(description = "参考钠含量 (mg/100g)", example = "385.0")
    private BigDecimal sodiumMg;

    @Schema(description = "参考糖含量 (g/100g)", example = "3.8")
    private BigDecimal sugarG;

    @Schema(description = "创建建档时间")
    private LocalDateTime createTime;
}
