package com.campus.foodsurveillance.service.impl;

import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.campus.foodsurveillance.dto.JobPositionCreateDTO;
import com.campus.foodsurveillance.mapper.JobPositionMapper;
import com.campus.foodsurveillance.model.JobPosition;
import com.campus.foodsurveillance.service.JobPositionService;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import java.time.LocalDateTime;

@Service
public class JobPositionServiceImpl extends ServiceImpl<JobPositionMapper, JobPosition>
        implements JobPositionService {

    @Override
    public JobPosition create(JobPositionCreateDTO dto) {
        if (dto == null || !StringUtils.hasText(dto.getTitle())) {
            throw new IllegalArgumentException("岗位名称不能为空");
        }
        JobPosition position = new JobPosition();
        position.setTitle(dto.getTitle().trim());
        position.setDepartment(dto.getDepartment());
        position.setDescription(dto.getDescription());
        position.setRequirements(dto.getRequirements());
        position.setSalaryRange(dto.getSalaryRange());
        position.setLocation(dto.getLocation());
        position.setCreateTime(LocalDateTime.now());
        save(position);
        return position;
    }
}
