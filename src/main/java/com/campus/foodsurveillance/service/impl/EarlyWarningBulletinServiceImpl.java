package com.campus.foodsurveillance.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.campus.foodsurveillance.mapper.EarlyWarningBulletinMapper;
import com.campus.foodsurveillance.model.EarlyWarningBulletin;
import com.campus.foodsurveillance.service.EarlyWarningBulletinService;
import org.springframework.stereotype.Service;

import java.util.List;

@Service
public class EarlyWarningBulletinServiceImpl extends ServiceImpl<EarlyWarningBulletinMapper, EarlyWarningBulletin> implements EarlyWarningBulletinService {

    @Override
    public List<EarlyWarningBulletin> getActiveBulletins() {
        return list(new LambdaQueryWrapper<EarlyWarningBulletin>()
                .eq(EarlyWarningBulletin::getStatus, 1)
                .orderByDesc(EarlyWarningBulletin::getCreateTime));
    }
}
