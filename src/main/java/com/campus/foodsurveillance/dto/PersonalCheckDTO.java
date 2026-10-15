package com.campus.foodsurveillance.dto;

import lombok.Data;
import java.util.List;

@Data
public class PersonalCheckDTO {
    private Long userId;
    private List<Long> dishIds; // 就餐计划选择的菜品ID列表
}
