package com.campus.foodsurveillance.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.campus.foodsurveillance.mapper.EarlyWarningBulletinMapper;
import com.campus.foodsurveillance.model.EarlyWarningBulletin;
import com.campus.foodsurveillance.service.EarlyWarningBulletinService;
import com.campus.foodsurveillance.util.RedisUtil;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.util.List;

@Slf4j
@Service
@RequiredArgsConstructor
public class EarlyWarningBulletinServiceImpl extends ServiceImpl<EarlyWarningBulletinMapper, EarlyWarningBulletin> implements EarlyWarningBulletinService {

    private static final String CACHE_KEY = "bulletin:active";
    private final RedisUtil redisUtil;

    @Override
    public List<EarlyWarningBulletin> getActiveBulletins() {
        log.debug("从数据库查询生效中的食品安全预警通告");
        return list(new LambdaQueryWrapper<EarlyWarningBulletin>()
                .eq(EarlyWarningBulletin::getStatus, 1)
                .orderByDesc(EarlyWarningBulletin::getCreateTime));
    }

    @Override
    @SuppressWarnings("unchecked")
    public List<EarlyWarningBulletin> getActiveBulletinsCached() {
        Object cached = redisUtil.get(CACHE_KEY);
        if (cached instanceof List<?>) {
            log.debug("从缓存获取生效预警通告: key={}", CACHE_KEY);
            return (List<EarlyWarningBulletin>) cached;
        }
        List<EarlyWarningBulletin> bulletins = getActiveBulletins();
        redisUtil.set(CACHE_KEY, bulletins, 300);
        log.info("查询生效预警通告完成: 共{}条记录", bulletins.size());
        return bulletins;
    }

    @Override
    public void publishAndEvict(EarlyWarningBulletin bulletin) {
        log.info("发布食品安全预警通告: title={}, level={}", bulletin.getTitle(), bulletin.getLevel());
        save(bulletin);
        redisUtil.delete(CACHE_KEY);
        log.info("预警通告发布成功并清除缓存: id={}, title={}", bulletin.getId(), bulletin.getTitle());
    }

    @Override
    public boolean revokeAndEvict(Long id) {
        EarlyWarningBulletin bulletin = getById(id);
        if (bulletin == null) {
            return false;
        }
        bulletin.setStatus(0);
        boolean updated = updateById(bulletin);
        redisUtil.delete(CACHE_KEY);
        log.info("预警通告已撤销并清除缓存: id={}, updated={}", id, updated);
        return updated;
    }
}
