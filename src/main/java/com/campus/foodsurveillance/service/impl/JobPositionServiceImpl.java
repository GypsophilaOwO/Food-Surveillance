package com.campus.foodsurveillance.service.impl;

import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.campus.foodsurveillance.dto.JobPositionCreateDTO;
import com.campus.foodsurveillance.mapper.JobPositionMapper;
import com.campus.foodsurveillance.model.JobPosition;
import com.campus.foodsurveillance.service.JobPositionService;
import com.campus.foodsurveillance.util.RedisUtil;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import java.time.LocalDateTime;
import java.util.List;

@Slf4j
@Service
@RequiredArgsConstructor
public class JobPositionServiceImpl extends ServiceImpl<JobPositionMapper, JobPosition>
        implements JobPositionService {

    private static final String CACHE_LIST_KEY = "job-position:list";
    private static final long CACHE_EXPIRE_SECONDS = 300;
    private final RedisUtil redisUtil;
    private final org.springframework.jdbc.core.JdbcTemplate db;
    @org.springframework.beans.factory.annotation.Value("${food.public-site:false}")
    private boolean publicSite;

    @Override
    public JobPosition create(JobPositionCreateDTO dto) {
        log.info("新增工作岗位请求: title={}", dto != null ? dto.getTitle() : null);
        if (dto == null || !StringUtils.hasText(dto.getTitle())) {
            log.warn("新增工作岗位失败: 岗位名称为空");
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
        log.info("新增工作岗位成功: id={}, title={}", position.getId(), position.getTitle());
        return position;
    }

    @Override
    @SuppressWarnings("unchecked")
    public List<JobPosition> listCached() {
        if (publicSite) return lambdaQuery()
                .notInSql(JobPosition::getId, "SELECT job_id FROM site_archived_job")
                .orderByDesc(JobPosition::getCreateTime).list();
        Object cached = redisUtil.get(CACHE_LIST_KEY);
        if (cached instanceof List<?>) {
            log.debug("从缓存获取工作岗位列表: key={}", CACHE_LIST_KEY);
            return (List<JobPosition>) cached;
        }
        List<JobPosition> positions = lambdaQuery().orderByDesc(JobPosition::getCreateTime).list();
        redisUtil.set(CACHE_LIST_KEY, positions, CACHE_EXPIRE_SECONDS);
        log.info("查询工作岗位列表完成: 共{}条记录", positions.size());
        return positions;
    }

    @Override
    public boolean deleteAndEvict(Long id) {
        log.info("删除工作岗位请求: id={}", id);
        if (publicSite) return db.update("""
                INSERT INTO site_archived_job(job_id)
                SELECT id FROM job_position WHERE id=? AND NOT EXISTS (
                    SELECT 1 FROM site_archived_job WHERE job_id=?)
                """, id, id) == 1;
        boolean deleted = removeById(id);
        if (deleted) {
            redisUtil.delete(CACHE_LIST_KEY);
            log.info("删除工作岗位成功并清除缓存: id={}", id);
        } else {
            log.warn("删除工作岗位失败, 岗位不存在: id={}", id);
        }
        return deleted;
    }
}
