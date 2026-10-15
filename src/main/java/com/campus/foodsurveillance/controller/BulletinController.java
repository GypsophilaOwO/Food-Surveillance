package com.campus.foodsurveillance.controller;

import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.model.EarlyWarningBulletin;
import com.campus.foodsurveillance.service.EarlyWarningBulletinService;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDateTime;
import java.util.List;

/**
 * 食品安全全局预警通报接口
 */
@RestController
@RequestMapping("/bulletin")
@RequiredArgsConstructor
public class BulletinController {

    private final EarlyWarningBulletinService bulletinService;

    @GetMapping("/active")
    public Result<List<EarlyWarningBulletin>> getActiveBulletins() {
        return Result.success(bulletinService.getActiveBulletins());
    }

    @PostMapping("/publish")
    public Result<EarlyWarningBulletin> publishBulletin(@RequestBody EarlyWarningBulletin bulletin) {
        bulletin.setCreateTime(LocalDateTime.now());
        if (bulletin.getStatus() == null) bulletin.setStatus(1);
        bulletinService.save(bulletin);
        return Result.success("预警通报发布成功", bulletin);
    }
}
