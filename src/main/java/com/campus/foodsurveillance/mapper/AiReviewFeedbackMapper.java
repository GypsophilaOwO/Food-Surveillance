package com.campus.foodsurveillance.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.baomidou.mybatisplus.core.metadata.IPage;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.campus.foodsurveillance.model.AiReviewFeedback;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;

@Mapper
public interface AiReviewFeedbackMapper extends BaseMapper<AiReviewFeedback> {

    List<Map<String, Object>> selectTopRiskIngredients(@Param("dataDomain") String dataDomain, @Param("limit") int limit);

    List<Map<String, Object>> selectStallRiskRanking(@Param("dataDomain") String dataDomain, @Param("limit") int limit);

    Map<String, Object> selectFeedbackSummary(@Param("dataDomain") String dataDomain);

    long countUncertainInspections(
            @Param("dataDomain") String dataDomain,
            @Param("confidenceFloor") BigDecimal confidenceFloor
    );

    List<Map<String, Object>> selectReviewQueue(
            @Param("dataDomain") String dataDomain,
            @Param("stallId") Long stallId,
            @Param("confidenceFloor") BigDecimal confidenceFloor,
            @Param("limit") int limit
    );

    IPage<Map<String, Object>> selectReviewQueuePage(
            Page<?> page,
            @Param("dataDomain") String dataDomain,
            @Param("stallId") Long stallId,
            @Param("confidenceFloor") BigDecimal confidenceFloor,
            @Param("reviewStatus") String reviewStatus,
            @Param("keyword") String keyword,
            @Param("matchedDishIds") List<Long> matchedDishIds,
            @Param("matchedStallIds") List<Long> matchedStallIds
    );

    Map<String, Object> selectClinicalTagExposure(@Param("dataDomain") String dataDomain);

    List<Map<String, Object>> selectStallCcpExposure(@Param("dataDomain") String dataDomain, @Param("limit") int limit);
}
