package com.campus.foodsurveillance.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import lombok.Data;

import java.util.List;
import java.util.Map;

@Data
@Schema(description = "OCR配料表识图结果智能对齐成分特征库请求")
public class OcrIngredientMatchDTO {

    @Schema(description = "OCR识别出的配料/添加剂名称列表")
    private List<String> ingredientNames;

    @Schema(description = "OCR识别出的完整包装原文（可选，用于辅助推导品类与温控）")
    private String extractedText;

    @Schema(description = "OCR解析出的营养成分表键值（可选）")
    private Map<String, Object> extractedNutrition;

    @Schema(description = "可选预填商品名")
    private String dishName;
}
