package com.campus.foodsurveillance.service.impl;

import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.campus.foodsurveillance.dto.JobPositionCreateDTO;
import com.campus.foodsurveillance.mapper.JobPositionMapper;
import com.campus.foodsurveillance.model.JobPosition;
import com.campus.foodsurveillance.service.JobPositionService;
import com.campus.foodsurveillance.util.RedisUtil;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import java.time.LocalDateTime;
import java.util.List;

@Service
@RequiredArgsConstructor
public class JobPositionServiceImpl extends ServiceImpl<JobPositionMapper, JobPosition>
        implements JobPositionService {

    private static final String CACHE_LIST_KEY = "job-position:list";
    private static final long CACHE_EXPIRE_SECONDS = 300;
    private final RedisUtil redisUtil;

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
        redisUtil.delete(CACHE_LIST_KEY);
        return position;
    }

    @Override
    @SuppressWarnings("unchecked")
    public List<JobPosition> listCached() {
        Object cached = redisUtil.get(CACHE_LIST_KEY);
        if (cached instanceof List<?>) {
            return (List<JobPosition>) cached;
        }
        List<JobPosition> positions = lambdaQuery().orderByDesc(JobPosition::getCreateTime).list();
        redisUtil.set(CACHE_LIST_KEY, positions, CACHE_EXPIRE_SECONDS);
        return positions;
    }

    @Override
    public boolean deleteAndEvict(Long id) {
        boolean deleted = removeById(id);
        if (deleted) {
            redisUtil.delete(CACHE_LIST_KEY);
        }
        return deleted;
    }
}
