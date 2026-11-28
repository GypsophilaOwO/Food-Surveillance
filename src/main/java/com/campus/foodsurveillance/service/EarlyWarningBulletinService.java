package com.campus.foodsurveillance.service;

import com.baomidou.mybatisplus.extension.service.IService;
import com.campus.foodsurveillance.model.EarlyWarningBulletin;

import java.util.List;

public interface EarlyWarningBulletinService extends IService<EarlyWarningBulletin> {
    List<EarlyWarningBulletin> getActiveBulletins();
    List<EarlyWarningBulletin> getActiveBulletinsCached();
    void publishAndEvict(EarlyWarningBulletin bulletin);
    boolean revokeAndEvict(Long id);
}
