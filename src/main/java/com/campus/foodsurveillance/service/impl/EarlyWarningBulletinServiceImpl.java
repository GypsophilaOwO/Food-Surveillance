package com.campus.foodsurveillance.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.campus.foodsurveillance.mapper.EarlyWarningBulletinMapper;
import com.campus.foodsurveillance.model.EarlyWarningBulletin;
import com.campus.foodsurveillance.service.EarlyWarningBulletinService;
import com.campus.foodsurveillance.util.RedisUtil;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

import java.util.List;

@Service
@RequiredArgsConstructor
public class EarlyWarningBulletinServiceImpl extends ServiceImpl<EarlyWarningBulletinMapper, EarlyWarningBulletin> implements EarlyWarningBulletinService {

    private static final String CACHE_KEY = "bulletin:active";
    private final RedisUtil redisUtil;

    @Override
    public List<EarlyWarningBulletin> getActiveBulletins() {
        return list(new LambdaQueryWrapper<EarlyWarningBulletin>()
                .eq(EarlyWarningBulletin::getStatus, 1)
                .orderByDesc(EarlyWarningBulletin::getCreateTime));
    }

    @Override
    @SuppressWarnings("unchecked")
    public List<EarlyWarningBulletin> getActiveBulletinsCached() {
        Object cached = redisUtil.get(CACHE_KEY);
        if (cached instanceof List<?>) return (List<EarlyWarningBulletin>) cached;
        List<EarlyWarningBulletin> bulletins = getActiveBulletins();
        redisUtil.set(CACHE_KEY, bulletins, 300);
        return bulletins;
    }

    @Override
    public void publishAndEvict(EarlyWarningBulletin bulletin) {
        save(bulletin);
        redisUtil.delete(CACHE_KEY);
    }
}
