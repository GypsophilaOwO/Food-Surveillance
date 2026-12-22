package com.campus.foodsurveillance.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.campus.foodsurveillance.mapper.CanteenStallMapper;
import com.campus.foodsurveillance.model.CanteenStall;
import com.campus.foodsurveillance.search.SmartSearchService;
import com.campus.foodsurveillance.service.CanteenStallService;
import com.campus.foodsurveillance.util.RedisUtil;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.lang.Nullable;
import org.springframework.stereotype.Service;

import java.util.List;

@Slf4j
@Service
public class CanteenStallServiceImpl extends ServiceImpl<CanteenStallMapper, CanteenStall> implements CanteenStallService {

    private final RedisUtil redisUtil;
    private final SmartSearchService smartSearchService;
    private static final String CACHE_KEY = "stall:list";

    public CanteenStallServiceImpl(RedisUtil redisUtil) {
        this(redisUtil, null);
    }

    @Autowired
    public CanteenStallServiceImpl(RedisUtil redisUtil, @Nullable SmartSearchService smartSearchService) {
        this.redisUtil = redisUtil;
        this.smartSearchService = smartSearchService;
    }

    @Override
    public List<CanteenStall> listCached() {
        return listCached(null);
    }

    @Override
    @SuppressWarnings("unchecked")
    public List<CanteenStall> listCached(String dataDomain) {
        String normDomain = (dataDomain != null && !dataDomain.isBlank()) ? dataDomain.trim().toUpperCase() : null;
        String key = normDomain == null ? CACHE_KEY : CACHE_KEY + ":" + normDomain;
        Object cached = redisUtil.get(key);
        if (cached instanceof List<?>) {
            log.debug("从缓存获取餐饮商户列表: key={}", key);
            return (List<CanteenStall>) cached;
        }
        LambdaQueryWrapper<CanteenStall> wrapper = new LambdaQueryWrapper<>();
        if (normDomain != null) {
            wrapper.eq(CanteenStall::getDataDomain, normDomain);
        }
        wrapper.orderByAsc(CanteenStall::getId);
        List<CanteenStall> stalls = list(wrapper);
        redisUtil.set(key, stalls, 300);
        log.info("查询餐饮商户列表完成: domain={}, 共{}条记录", normDomain, stalls.size());
        return stalls;
    }

    @Override
    public void createAndEvict(CanteenStall stall) {
        log.info("新增餐饮商户: stallName={}", stall.getStallName());
        if (stall.getDataDomain() == null || stall.getDataDomain().isBlank()) {
            stall.setDataDomain("CN");
        }
        save(stall);
        InspectionWorkflow.afterCommit(this::evictAllStallCaches);
        log.info("餐饮商户创建成功并清除缓存: id={}, stallName={}", stall.getId(), stall.getStallName());
    }

    @Override
    public boolean updateStatusAndEvict(Long id, Integer status) {
        CanteenStall stall = getById(id);
        if (stall == null) {
            return false;
        }
        stall.setStatus(status);
        boolean updated = updateById(stall);
        InspectionWorkflow.afterCommit(this::evictAllStallCaches);
        log.info("餐饮商户营业状态已更新并清除缓存: id={}, status={}, updated={}", id, status, updated);
        return updated;
    }

    private void evictAllStallCaches() {
        redisUtil.delete(CACHE_KEY);
        redisUtil.delete(CACHE_KEY + ":CN");
        redisUtil.delete(CACHE_KEY + ":US");
        redisUtil.delete("inspection:overview:stats");
        redisUtil.delete("inspection:overview:stats:CN");
        redisUtil.delete("inspection:overview:stats:US");
        for (String scope : new String[]{"ALL", "CN", "US"}) {
            redisUtil.delete(AiGovernanceServiceImpl.ANALYTICS_CACHE_PREFIX + ":" + scope);
        }
        if (smartSearchService != null) {
            smartSearchService.evictIndex();
        }
    }
}
