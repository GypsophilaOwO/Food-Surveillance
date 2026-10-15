package com.campus.foodsurveillance.service.impl;

import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.campus.foodsurveillance.mapper.FoodIngredientMapper;
import com.campus.foodsurveillance.model.FoodIngredient;
import com.campus.foodsurveillance.service.FoodIngredientService;
import org.springframework.stereotype.Service;

@Service
public class FoodIngredientServiceImpl extends ServiceImpl<FoodIngredientMapper, FoodIngredient> implements FoodIngredientService {
}
