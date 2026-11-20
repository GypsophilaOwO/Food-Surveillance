package com.campus.foodsurveillance.service;

import com.baomidou.mybatisplus.extension.service.IService;
import com.campus.foodsurveillance.dto.JobPositionCreateDTO;
import com.campus.foodsurveillance.model.JobPosition;

import java.util.List;

public interface JobPositionService extends IService<JobPosition> {
    JobPosition create(JobPositionCreateDTO dto);
    List<JobPosition> listCached();
    boolean deleteAndEvict(Long id);
}
