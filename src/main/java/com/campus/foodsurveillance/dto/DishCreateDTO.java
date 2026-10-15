package com.campus.foodsurveillance.dto;

import lombok.Data;
import java.math.BigDecimal;
import java.util.List;

@Data
public class DishCreateDTO {
    private Long stallId;
    private String dishName;
    private String category;
    private BigDecimal price;
    private String cookingMethod;
    private Integer shelfLifeHours;
    private String storageTemp;
    
    // 菜品配方成分关联列表
    private List<IngredientItem> ingredients;

    @Data
    public static class IngredientItem {
        private Long ingredientId;
        private String proportion;
        private BigDecimal dosageMg;
        private Integer isRaw; // 0: 熟化, 1: 生鲜冷拌
    }
}
