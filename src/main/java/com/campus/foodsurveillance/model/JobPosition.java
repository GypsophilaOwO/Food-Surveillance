package com.campus.foodsurveillance.model;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import io.swagger.v3.oas.annotations.media.Schema;
import lombok.Data;

import java.time.LocalDateTime;

@Data
@TableName("job_position")
@Schema(description = "工作岗位")
public class JobPosition {

    @TableId(type = IdType.AUTO)
    @Schema(description = "岗位ID", example = "1")
    private Long id;

    @Schema(description = "岗位名称", example = "食品安全巡检员")
    private String title;

    @Schema(description = "所属部门", example = "食品安全监管部")
    private String department;

    @Schema(description = "岗位描述")
    private String description;

    @Schema(description = "任职要求")
    private String requirements;

    @Schema(description = "薪资范围", example = "面议")
    private String salaryRange;

    @Schema(description = "工作地点", example = "第一学生食堂")
    private String location;

    @Schema(description = "创建时间")
    private LocalDateTime createTime;
}
