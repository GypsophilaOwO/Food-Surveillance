package com.campus.foodsurveillance.service;

import com.baomidou.mybatisplus.extension.service.IService;
import com.campus.foodsurveillance.model.CanteenStall;

import java.util.List;

public interface CanteenStallService extends IService<CanteenStall> {
    List<CanteenStall> listCached();
    List<CanteenStall> listCached(String dataDomain);
    void createAndEvict(CanteenStall stall);
    boolean updateStatusAndEvict(Long id, Integer status);
}
