package com.campus.foodsurveillance.event;

import lombok.Getter;
import org.springframework.context.ApplicationEvent;

/**
 * 高危巡检隐患领域事件（用于主流程解耦异步审计与预警联动）
 */
@Getter
public class HighRiskInspectionEvent extends ApplicationEvent {

    private final Long inspectionId;
    private final Long dishId;
    private final String dishName;
    private final Long stallId;
    private final String predictedLevel;
    private final Double riskScore;

    public HighRiskInspectionEvent(
            Object source,
            Long inspectionId,
            Long dishId,
            String dishName,
            Long stallId,
            String predictedLevel,
            Double riskScore) {
        super(source);
        this.inspectionId = inspectionId;
        this.dishId = dishId;
        this.dishName = dishName;
        this.stallId = stallId;
        this.predictedLevel = predictedLevel;
        this.riskScore = riskScore;
    }
}
