package com.campus.foodsurveillance.event;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.campus.foodsurveillance.model.EarlyWarningBulletin;
import com.campus.foodsurveillance.service.EarlyWarningBulletinService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

import java.time.LocalDateTime;

/**
 * 通告和巡检写入同一数据库，监听器异常必须传回建档事务。
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class HighRiskInspectionEventListener {

    private final EarlyWarningBulletinService bulletinService;

    @EventListener
    public void onHighRiskDetected(HighRiskInspectionEvent event) {
        String dish = event.getDishName() == null ? "菜品#" + event.getDishId() : event.getDishName();
        String title = "【巡检预警 #" + event.getInspectionId() + "】" + dish;
        long existing = bulletinService.count(new LambdaQueryWrapper<EarlyWarningBulletin>()
                .eq(EarlyWarningBulletin::getStatus, 1)
                .eq(EarlyWarningBulletin::getTargetStallId, event.getStallId())
                .eq(EarlyWarningBulletin::getTitle, title));
        if (existing > 0) return;

        bulletinService.publishAndEvict(EarlyWarningBulletin.builder()
                .title(title)
                .level("URGENT")
                .publisher("食安巡检系统")
                .content(String.format("巡检工单 #%d 涉及菜品【%s】，原始风险分 %.1f，当前定级 %s，请责任档口立即核查。",
                        event.getInspectionId(), dish, event.getRiskScore(), event.getPredictedLevel()))
                .targetStallId(event.getStallId())
                .status(1)
                .createTime(LocalDateTime.now())
                .build());
    }

    public record Resolved(Long inspectionId, Long stallId) {}

    @EventListener
    public void onResolved(Resolved event) {
        for (EarlyWarningBulletin bulletin : bulletinService.list(new LambdaQueryWrapper<EarlyWarningBulletin>()
                .eq(EarlyWarningBulletin::getStatus, 1)
                .eq(EarlyWarningBulletin::getPublisher, "食安巡检系统")
                .eq(EarlyWarningBulletin::getTargetStallId, event.stallId())
                .likeRight(EarlyWarningBulletin::getTitle, "【巡检预警 #" + event.inspectionId() + "】"))) {
            if (!bulletinService.revokeAndEvict(bulletin.getId())) {
                throw new IllegalStateException("巡检通告解除失败");
            }
        }
    }
}
