package com.campus.foodsurveillance.service;

import com.baomidou.mybatisplus.extension.service.IService;
import com.campus.foodsurveillance.dto.JobPositionCreateDTO;
import com.campus.foodsurveillance.model.JobPosition;

public interface JobPositionService extends IService<JobPosition> {
    JobPosition create(JobPositionCreateDTO dto);
}
