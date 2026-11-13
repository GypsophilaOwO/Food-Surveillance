package com.campus.foodsurveillance.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import lombok.Data;

@Data
@Schema(description = "新增工作岗位请求")
public class JobPositionCreateDTO {

    @Schema(description = "岗位名称", example = "食品安全巡检员", requiredMode = Schema.RequiredMode.REQUIRED)
    @NotBlank(message = "岗位名称不能为空")
    @Size(max = 100, message = "岗位名称不能超过100个字符")
    private String title;

    @Schema(description = "所属部门", example = "食品安全监管部")
    private String department;

    @Schema(description = "岗位描述", example = "负责食堂食品安全巡查与风险记录")
    private String description;

    @Schema(description = "任职要求", example = "具备食品安全相关知识")
    private String requirements;

    @Schema(description = "薪资范围", example = "面议")
    private String salaryRange;

    @Schema(description = "工作地点", example = "第一学生食堂")
    private String location;
}
