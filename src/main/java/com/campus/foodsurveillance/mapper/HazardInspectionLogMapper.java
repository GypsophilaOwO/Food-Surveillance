package com.campus.foodsurveillance.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.baomidou.mybatisplus.core.metadata.IPage;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.campus.foodsurveillance.model.HazardInspectionLog;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

import java.util.List;
import java.util.Map;

@Mapper
public interface HazardInspectionLogMapper extends BaseMapper<HazardInspectionLog> {

    List<Map<String, Object>> listInspectionDetails(
            @Param("stallId") Long stallId,
            @Param("inspectionStatus") String inspectionStatus,
            @Param("mlPredictedLevel") String mlPredictedLevel,
            @Param("keyword") String keyword,
            @Param("dataDomain") String dataDomain
    );

    IPage<Map<String, Object>> listInspectionDetailsPage(
            Page<Map<String, Object>> page,
            @Param("stallId") Long stallId,
            @Param("inspectionStatus") String inspectionStatus,
            @Param("mlPredictedLevel") String mlPredictedLevel,
            @Param("keyword") String keyword,
            @Param("dataDomain") String dataDomain,
            @Param("matchedDishIds") List<Long> matchedDishIds,
            @Param("matchedStallIds") List<Long> matchedStallIds
    );

    Map<String, Object> selectOverviewCounts();

    Map<String, Object> selectOverviewCountsByDomain(@Param("dataDomain") String dataDomain);

    Map<String, Object> selectDomainBreakdownCounts();

    List<Map<String, Object>> selectRecentPendingSummary(@Param("limit") int limit);

    List<Map<String, Object>> selectRecentPendingSummaryByDomain(@Param("dataDomain") String dataDomain, @Param("limit") int limit);
}
