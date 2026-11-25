package com.campus.foodsurveillance.service.impl;

import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.campus.foodsurveillance.mapper.CanteenStallMapper;
import com.campus.foodsurveillance.model.CanteenStall;
import com.campus.foodsurveillance.service.CanteenStallService;
import com.campus.foodsurveillance.util.RedisUtil;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.util.List;

@Slf4j
@Service
@RequiredArgsConstructor
public class CanteenStallServiceImpl extends ServiceImpl<CanteenStallMapper, CanteenStall> implements CanteenStallService {

    private final RedisUtil redisUtil;
    private static final String CACHE_KEY = "stall:list";

    @Override
    @SuppressWarnings("unchecked")
    public List<CanteenStall> listCached() {
        Object cached = redisUtil.get(CACHE_KEY);
        if (cached instanceof List<?>) {
            log.debug("从缓存获取餐饮商户列表: key={}", CACHE_KEY);
            return (List<CanteenStall>) cached;
        }
        List<CanteenStall> stalls = list();
        redisUtil.set(CACHE_KEY, stalls, 300);
        log.info("查询餐饮商户列表完成: 共{}条记录", stalls.size());
        return stalls;
    }

    @Override
    public void createAndEvict(CanteenStall stall) {
        log.info("新增餐饮商户: stallName={}", stall.getStallName());
        save(stall);
        redisUtil.delete(CACHE_KEY);
        log.info("餐饮商户创建成功并清除缓存: id={}, stallName={}", stall.getId(), stall.getStallName());
    }
}
