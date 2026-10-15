package com.campus.foodsurveillance.vo;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import java.util.List;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class PersonalWarningResultVO {
    private Long userId;
    private String userName;
    private String warningLevel;        // GREEN_SAFE, YELLOW_CARE, ORANGE_WARN, RED_DANGER
    private String warningBadge;        // 提示徽章: "【绿色安全】", "【红色高度危险】"
    private List<String> matchedAllergens;
    private List<String> matchedChronicRisks;
    private List<CrossHazardDetailVO> crossDishHazards; // 跨菜品成分碰撞危险
    private List<String> healthAdviceList;              // 个性化饮食防范与营养建议
    private MlPredictionResultVO mlEvaluation;          // 机器学习给出的个性化风险预测
}
