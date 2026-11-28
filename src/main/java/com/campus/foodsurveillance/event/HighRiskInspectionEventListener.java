package com.campus.foodsurveillance.event;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.campus.foodsurveillance.model.EarlyWarningBulletin;
import com.campus.foodsurveillance.service.EarlyWarningBulletinService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.context.event.EventListener;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Component;

import java.time.LocalDateTime;

/**
 * 异步处理高危巡检事件：自动审计记录并避免主请求线程阻塞
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class HighRiskInspectionEventListener {

    private final EarlyWarningBulletinService bulletinService;

    @Async("foodSurveillanceTaskExecutor")
    @EventListener
    public void onHighRiskDetected(HighRiskInspectionEvent event) {
        try {
            String autoTitle = String.format("【AI 自动巡检高危警示】%s 检出 %s 风险隐患",
                    event.getDishName() != null ? event.getDishName() : ("菜品#" + event.getDishId()),
                    event.getPredictedLevel());

            long existingCount = bulletinService.count(new LambdaQueryWrapper<EarlyWarningBulletin>()
                    .eq(EarlyWarningBulletin::getStatus, 1)
                    .eq(EarlyWarningBulletin::getTargetStallId, event.getStallId())
                    .eq(EarlyWarningBulletin::getTitle, autoTitle));

            if (existingCount == 0) {
                EarlyWarningBulletin bulletin = EarlyWarningBulletin.builder()
                        .title(autoTitle)
                        .level("URGENT")
                        .publisher("AI 智能巡检异步审计引擎")
                        .content(String.format(
                                "巡检工单 #%d 自动研判菜品【%s】综合风险分 %.1f（定级：%s），已异步下发限期整改通知，请责任档口核查配方及温控工艺。",
                                event.getInspectionId() != null ? event.getInspectionId() : 0L,
                                event.getDishName() != null ? event.getDishName() : ("菜品#" + event.getDishId()),
                                event.getRiskScore() != null ? event.getRiskScore() : 0.0,
                                event.getPredictedLevel()))
                        .targetStallId(event.getStallId())
                        .status(1)
                        .createTime(LocalDateTime.now())
                        .build();
                bulletinService.publishAndEvict(bulletin);
                log.info("[AsyncAudit] 已异步生成高危警示通告: stallId={}, dishId={}, title={}",
                        event.getStallId(), event.getDishId(), autoTitle);
            } else {
                log.info("[AsyncAudit] 相同档口高危通告已处于生效状态，跳过重复创建: stallId={}, dishId={}",
                        event.getStallId(), event.getDishId());
            }
        } catch (Exception e) {
            log.error("[AsyncAudit] 异步处理高危巡检事件异常: dishId={}, error={}",
                    event.getDishId(), e.getMessage(), e);
        }
    }
}
