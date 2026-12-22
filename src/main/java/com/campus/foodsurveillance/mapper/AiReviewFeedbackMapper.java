package com.campus.foodsurveillance.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.baomidou.mybatisplus.core.metadata.IPage;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.campus.foodsurveillance.model.AiReviewFeedback;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

@Mapper
public interface AiReviewFeedbackMapper extends BaseMapper<AiReviewFeedback> {

    List<Map<String, Object>> selectTopRiskIngredients(@Param("dataDomain") String dataDomain, @Param("limit") int limit);

    List<Map<String, Object>> selectStallRiskRanking(@Param("dataDomain") String dataDomain,
                                                    @Param("limit") int limit, @Param("demo") boolean demo);

    Map<String, Object> selectFeedbackSummary(@Param("dataDomain") String dataDomain);

    long countUncertainInspections(
            @Param("dataDomain") String dataDomain,
            @Param("confidenceFloor") BigDecimal confidenceFloor
    );

    record ReviewScope(String dataDomain, Long stallId, BigDecimal confidenceFloor, String keyword,
                       List<Long> matchedDishIds, List<Long> matchedStallIds) {}

    List<Map<String, Object>> selectReviewQueue(@Param("scope") ReviewScope scope, @Param("limit") int limit);

    Map<String, Object> selectReviewQueueSummary(@Param("scope") ReviewScope scope);

    long countSpotChecks(@Param("scope") ReviewScope scope);

    IPage<Map<String, Object>> selectSpotChecks(Page<?> page, @Param("scope") ReviewScope scope);

    // Internal projection only. Do not include free text, review notes or user identifiers.
    record LearningRow(Long stall, LocalDateTime inspected, LocalDateTime reviewed, String descriptionHash,
                       String original, String corrected, String verdict, String decision,
                       Integer synced, Integer documented) {}

    List<LearningRow> selectLearningRows(@Param("owner") long owner, @Param("limit") int limit);

    IPage<Map<String, Object>> selectReviewQueuePage(
            Page<?> page, @Param("scope") ReviewScope scope, @Param("reviewStatus") String reviewStatus);

    Map<String, Object> selectClinicalTagExposure(@Param("dataDomain") String dataDomain);

    List<Map<String, Object>> selectStallCcpExposure(@Param("dataDomain") String dataDomain, @Param("limit") int limit);
}
