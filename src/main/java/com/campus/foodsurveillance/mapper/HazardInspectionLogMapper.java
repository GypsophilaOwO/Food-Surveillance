package com.campus.foodsurveillance.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.campus.foodsurveillance.model.HazardInspectionLog;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

import java.util.List;
import java.util.Map;

/**
 * 食品安全隐患智能巡检记录数据访问层
 * 继承 BaseMapper 获得单表 CRUD，自定义多表联查 SQL 在 XML 中实现
 */
@Mapper
public interface HazardInspectionLogMapper extends BaseMapper<HazardInspectionLog> {

    /**
     * 多表联查：联合 hazard_inspection_log（巡检记录）、food_dish（食品档案）、canteen_stall（商户档口）三张表
     * 动态条件查询完整的巡检排查与商户责任追溯详情
     *
     * @param stallId           所属商户/档口ID (可选)
     * @param inspectionStatus  整改状态: PENDING / RECTIFIED / DISMISSED (可选)
     * @param mlPredictedLevel  AI预测风险等级: HIGH_HAZARD / MEDIUM_RISK / LOW_RISK / SAFE (可选)
     * @param keyword           关键字模糊匹配（食品名称或商户名称）(可选)
     * @return 多表查询结果列表，列名以 AS 别名转为驼峰命名
     */
    List<Map<String, Object>> listInspectionDetails(
            @Param("stallId") Long stallId,
            @Param("inspectionStatus") String inspectionStatus,
            @Param("mlPredictedLevel") String mlPredictedLevel,
            @Param("keyword") String keyword
    );
}
