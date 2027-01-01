package com.campus.foodsurveillance.service;

import com.campus.foodsurveillance.dto.DishCheckDTO;
import com.campus.foodsurveillance.dto.MultiDishCrossCheckDTO;
import com.campus.foodsurveillance.ml.MlFeatureVector;
import com.campus.foodsurveillance.model.CrossHazardRule;
import com.campus.foodsurveillance.model.FoodHazardControlGuide;
import com.campus.foodsurveillance.vo.CrossHazardDetailVO;
import com.campus.foodsurveillance.vo.DishSafetyReportVO;
import com.campus.foodsurveillance.vo.OcrScanResultVO;
import org.springframework.web.multipart.MultipartFile;

import java.util.List;

public interface CrossHazardDetectionService {
    /**
     * 单个菜品内部成分交叉安全检测与机器学习隐患识别
     */
    DishSafetyReportVO inspectDish(DishCheckDTO dto);

    /**
     * 跨菜品组合同餐摄入成分交叉检测 (例如菜品A + 菜品B 跨菜品相克碰撞)
     */
    List<CrossHazardDetailVO> detectMultiDishCrossHazards(MultiDishCrossCheckDTO dto);

    /**
     * 提取成分集合的交叉规则命中与特征抽取
     */
    List<CrossHazardRule> findCrossRules(List<Long> ingredientIds);

    /**
     * 匹配菜品关联的单食材天然毒素/食源性致病菌后厨控制红线 (CCP)
     */
    List<FoodHazardControlGuide> matchHazardGuidesForDish(Long dishId);

    /**
     * 构建标准特征向量
     */
    MlFeatureVector extractFeatures(Long dishId, Double currentStorageHours, Double currentEnvTemp);

    OcrScanResultVO scanLabelImage(MultipartFile file);

    /** Only the packaging UI accepts guidance without a food assessment. */
    OcrScanResultVO scanPackagePhoto(MultipartFile file);

    OcrScanResultVO scanLabelText(String text);
}
