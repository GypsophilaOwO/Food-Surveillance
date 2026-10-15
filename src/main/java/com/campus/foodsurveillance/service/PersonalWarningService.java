package com.campus.foodsurveillance.service;

import com.baomidou.mybatisplus.extension.service.IService;
import com.campus.foodsurveillance.dto.PersonalCheckDTO;
import com.campus.foodsurveillance.model.PersonalWarningLog;
import com.campus.foodsurveillance.vo.PersonalWarningResultVO;

import java.util.List;

public interface PersonalWarningService extends IService<PersonalWarningLog> {
    /**
     * 针对指定消费者/用户进行个性化食品安全与成分交叉预警评估
     */
    PersonalWarningResultVO evaluatePersonalWarning(PersonalCheckDTO dto);

    /**
     * 获取用户历史饮食预警记录
     */
    List<PersonalWarningLog> getUserWarningHistory(Long userId);
}
