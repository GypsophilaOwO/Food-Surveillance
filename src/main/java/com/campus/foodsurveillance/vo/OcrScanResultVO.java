package com.campus.foodsurveillance.vo;

import com.campus.foodsurveillance.model.FoodAdditiveStandard;
import com.campus.foodsurveillance.model.FoodHazardControlGuide;
import io.swagger.v3.oas.annotations.media.Schema;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;
import java.util.Map;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@Schema(description = "包装配料表拍照 OCR 与 PyTorch 多模态食安扫雷结果")
public class OcrScanResultVO {

    @Schema(description = "本地图片静态访问路径")
    private String imageUrl;

    @Schema(description = "包装图像的类别候选、拍摄引导与归一化标记，仅用于人工核对")
    private Map<String, Object> packageVision;

    @Schema(description = "RapidOCR 提取出的原始文本行")
    private List<String> ocrLines;

    @Schema(description = "拼接标准化后的完整配料文本")
    private String extractedText;

    @Schema(description = "是否定位到包含配料项的配料表区域")
    private Boolean hasIngredientList;

    @Schema(description = "结构化提取出的食材/配料/添加剂关键词")
    private List<String> detectedIngredients;

    @Schema(description = "命中的高关注添加剂列表")
    private List<String> highConcernAdditives;

    @Schema(description = "匹配到的常见致敏原提示词")
    private List<String> matchedAllergenHints;

    @Schema(description = "PyTorch 多模态深度学习评估结果")
    private MlPredictionResultVO mlPrediction;

    @Schema(description = "ConText 状态机识别并豁免的否定声明原文 (如 不含花生)")
    private List<String> negatedClaims;

    @Schema(description = "被 ConText 排除的否定过敏原")
    private List<String> negatedAllergens;

    @Schema(description = "被 ConText 排除的否定添加剂")
    private List<String> negatedAdditives;

    @Schema(description = "仅存在产线共用/微量风险提示的过敏原")
    private List<String> mayContainAllergens;

    @Schema(description = "包装上关于可能含有或共线生产的声明原文，不计入配方")
    private List<String> mayContainClaims;

    @Schema(description = "OCR 坐标表格 + BiGRU 序列标注解析出的每 100g 结构化营养成分表")
    private Map<String, Object> extractedNutrition;

    @Schema(description = "ConText 识别出的违规非法添加物/高危污染物清单")
    private List<String> presentIllegalSubstances;

    @Schema(description = "反查权威 GB 2760 & EFSA 添加剂毒理限量库命中的标准详情")
    private List<FoodAdditiveStandard> matchedAdditiveStandards;

    @Schema(description = "匹配的高危食材天然毒素/致病菌/GB 7718 隐性致敏防控指南")
    private List<FoodHazardControlGuide> matchedHazardGuides;

    @Schema(description = "联动当前登录用户健康档案（致敏原/慢病/常用药）的个性化避雷结论")
    private Map<String, Object> personalHealthCheck;
}
