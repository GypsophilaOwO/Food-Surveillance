package com.campus.foodsurveillance.controller;

import com.campus.foodsurveillance.annotation.OwnerChange;

import com.campus.foodsurveillance.annotation.RequireRole;
import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.dto.JobPositionCreateDTO;
import com.campus.foodsurveillance.model.JobPosition;
import com.campus.foodsurveillance.service.JobPositionService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Positive;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;
import org.springframework.validation.annotation.Validated;

import java.util.List;

@Tag(name = "11. 工作岗位管理", description = "岗位列表查询、管理员新增与删除岗位")
@RestController
@RequestMapping("/job-position")
@RequiredArgsConstructor
@Validated
public class JobPositionController {

    private final JobPositionService jobPositionService;

    @Operation(summary = "查询工作岗位列表")
    @GetMapping("/list")
    public Result<List<JobPosition>> list() {
        return Result.success(jobPositionService.listCached());
    }

    @Operation(summary = "新增工作岗位", description = "需要先登录，且 JWT 中的角色必须为 ADMIN")
    @RequireRole("ADMIN")
    @PostMapping
    @OwnerChange(OwnerChange.Kind.JOB_CREATE)
    public Result<JobPosition> create(@Valid @RequestBody JobPositionCreateDTO dto) {
        try {
            return Result.success("岗位新增成功", jobPositionService.create(dto));
        } catch (IllegalArgumentException e) {
            return Result.error(400, e.getMessage());
        }
    }

    @Operation(summary = "删除工作岗位", description = "需要先登录，且 JWT 中的角色必须为 ADMIN")
    @RequireRole("ADMIN")
    @DeleteMapping("/{id}")
    @OwnerChange(OwnerChange.Kind.JOB_ARCHIVE)
    public Result<Void> delete(@PathVariable @Positive(message = "岗位ID必须大于0") Long id) {
        if (id == null || !jobPositionService.deleteAndEvict(id)) {
            return Result.error(404, "岗位不存在");
        }
        return Result.success("岗位已移出列表", null);
    }
}
