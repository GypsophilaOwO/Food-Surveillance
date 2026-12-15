package com.campus.foodsurveillance.vo;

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
@Schema(description = "消费者个性化食品安全预警评估结果")
public class PersonalWarningResultVO {

    @Schema(description = "就餐消费者用户ID", example = "2")
    private Long userId;

    @Schema(description = "消费者姓名", example = "张先生(海鲜/花生过敏体质)")
    private String userName;

    @Schema(description = "本次评估使用的档案名称（本人或指定家庭成员）", example = "张爸爸(心血管用药关怀)")
    private String profileLabel;

    @Schema(description = "选中的不同菜品数量")
    private int requestedDishCount;

    @Schema(description = "已查到菜品、配方和全部关联原料的菜品数量")
    private int checkedDishCount;

    @Schema(description = "评估覆盖不足或需复核的原因")
    private List<String> reviewReasons;

    @Schema(description = "本次评估是否已写入预警历史")
    private boolean historySaved;

    @Schema(description = "预警响应等级 (GREEN_SAFE, YELLOW_CARE, ORANGE_WARN, RED_DANGER)", example = "RED_DANGER")
    private String warningLevel;

    @Schema(description = "预警警报徽章标题", example = "【红色高度危险】")
    private String warningBadge;

    @Schema(description = "命中的就餐者致敏原列表", example = "[\"基围虾\"]")
    private List<String> matchedAllergens;

    @Schema(description = "命中的慢性代谢疾病禁忌风险", example = "[\"痛风高尿酸人群摄入高嘌呤食材\"]")
    private List<String> matchedChronicRisks;

    @Schema(description = "跨菜品原料交叉相克冲突列表")
    private List<CrossHazardDetailVO> crossDishHazards;

    @Schema(description = "命中的 NMPA 药物-食物相互作用风险列表")
    private List<DrugConflictMatchVO> matchedDrugConflicts;

    @Schema(description = "医疗/用药免责声明（命中药食冲突时返回）")
    private String medicalDisclaimer;

    @Schema(description = "个性化健康防护与就餐营养建议")
    private List<String> healthAdviceList;

    @Schema(description = "按本餐份量估算营养值及钠参考占比。某项数据不完整时对应总计为空。")
    private Map<String, Object> mealNutritionSummary;

    @Schema(description = "机器学习个性化综合风险评估推断")
    private MlPredictionResultVO mlEvaluation;
}
