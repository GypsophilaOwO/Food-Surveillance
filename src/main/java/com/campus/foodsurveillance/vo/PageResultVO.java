package com.campus.foodsurveillance.vo;

import io.swagger.v3.oas.annotations.media.Schema;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@Schema(description = "标准分页响应结果")
public class PageResultVO<T> {

    @Schema(description = "当前页数据列表")
    private List<T> records;

    @Schema(description = "符合条件的总记录数")
    private long total;

    @Schema(description = "当前页码（从 1 开始）")
    private long page;

    @Schema(description = "每页大小")
    private long size;

    @Schema(description = "总页数")
    private long pages;
}
