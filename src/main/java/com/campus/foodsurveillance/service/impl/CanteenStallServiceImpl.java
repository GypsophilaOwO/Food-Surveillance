package com.campus.foodsurveillance.service.impl;

import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.campus.foodsurveillance.mapper.CanteenStallMapper;
import com.campus.foodsurveillance.model.CanteenStall;
import com.campus.foodsurveillance.service.CanteenStallService;
import com.campus.foodsurveillance.util.RedisUtil;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

import java.util.List;

@Service
@RequiredArgsConstructor
public class CanteenStallServiceImpl extends ServiceImpl<CanteenStallMapper, CanteenStall> implements CanteenStallService {

    private final RedisUtil redisUtil;
    private static final String CACHE_KEY = "stall:list";

    @Override
    @SuppressWarnings("unchecked")
    public List<CanteenStall> listCached() {
        Object cached = redisUtil.get(CACHE_KEY);
        if (cached instanceof List<?>) return (List<CanteenStall>) cached;
        List<CanteenStall> stalls = list();
        redisUtil.set(CACHE_KEY, stalls, 300);
        return stalls;
    }

    @Override
    public void createAndEvict(CanteenStall stall) {
        save(stall);
        redisUtil.delete(CACHE_KEY);
    }
}
