package com.campus.foodsurveillance.dto;

import lombok.Data;
import java.util.List;

@Data
public class MultiDishCrossCheckDTO {
    private List<Long> dishIds; // 跨菜品组合检测 (例如一餐中点了菜品A和菜品B，检测二者原料是否跨菜品交叉相克)
}
