package com.campus.foodsurveillance.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.baomidou.mybatisplus.core.metadata.IPage;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.campus.foodsurveillance.model.AiReviewFeedback;
import com.campus.foodsurveillance.model.HazardInspectionLog;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;

@Mapper
public interface HazardInspectionLogMapper extends BaseMapper<HazardInspectionLog> {

    @Select("SELECT * FROM hazard_inspection_log WHERE id = #{id} FOR UPDATE")
    HazardInspectionLog lockForUpdate(@Param("id") Long id);

    boolean isDemoRecord(@Param("id") Long id);
    List<HazardInspectionLog> profileHistory(@Param("stallId") Long stallId);
    List<HazardInspectionLog> pendingBusinessInspections();

    record RequestReceipt(Long inspectionId, String payloadHash) {}
    record Debits(BigDecimal risk, BigDecimal rejection) {}
    record ReviewReceipt(String payloadHash, String responseSnapshot) {}

    // 包含最近一次仅补录的操作。工单等级、状态即使相同也不能覆盖后来提交的意见。
    @Select("""
            SELECT SHA2(JSON_ARRAY(h.id,h.dish_id,h.stall_id,h.inspection_source,h.inspection_status,
                    h.ml_predicted_level,h.ml_confidence,h.composite_risk_score,h.rectification_remark,
                    h.inspection_evidence,h.detected_rules,a.risk_debit,a.rejection_debit,
                    f.ai_predicted_level,f.corrected_level,f.review_note,
                    (SELECT MAX(r.id) FROM inspection_review_history r WHERE r.inspection_id=h.id)),256)
            FROM hazard_inspection_log h
            LEFT JOIN inspection_accounting a ON a.inspection_id=h.id
            LEFT JOIN ai_review_feedback f ON f.inspection_id=h.id
            WHERE h.id=#{id}
            """)
    String reviewVersion(@Param("id") Long id);

    @Select("SELECT payload_hash,response_snapshot FROM inspection_review_receipt WHERE request_key=#{key}")
    ReviewReceipt findReviewReceipt(@Param("key") String key);

    @Insert("""
            INSERT INTO inspection_review_receipt(request_key,inspection_id,payload_hash,response_snapshot)
            VALUES(#{key},#{id},#{hash},#{response})
            """)
    int rememberReview(@Param("key") String key, @Param("id") Long id,
                       @Param("hash") String hash, @Param("response") String response);

    @Select("SELECT inspection_id, payload_hash FROM inspection_request_receipt WHERE request_key=#{key}")
    RequestReceipt findReceipt(@Param("key") String key);

    @Insert("INSERT INTO inspection_request_receipt(request_key, payload_hash, inspection_id) VALUES(#{key},#{hash},#{id})")
    void rememberReceipt(@Param("key") String key, @Param("hash") String hash, @Param("id") Long id);

    @Select("SELECT risk_debit, rejection_debit FROM inspection_accounting WHERE inspection_id=#{id}")
    Debits debits(@Param("id") Long id);

    @Select("SELECT report_snapshot FROM inspection_accounting WHERE inspection_id=#{id}")
    String reportSnapshot(@Param("id") Long id);

    @Insert("""
            INSERT INTO inspection_accounting(inspection_id, risk_debit, rejection_debit, report_snapshot)
            VALUES(#{id}, #{risk}, #{rejection}, #{snapshot})
            ON DUPLICATE KEY UPDATE risk_debit=#{risk}, rejection_debit=#{rejection}
            """)
    void storeAccounting(@Param("id") Long id, @Param("risk") BigDecimal risk,
                         @Param("rejection") BigDecimal rejection, @Param("snapshot") String snapshot);

    @Insert("""
            INSERT INTO inspection_review_history(inspection_id,reviewer_id,human_verdict,corrected_level,
              review_note,sync_work_order,previous_status,resulting_status)
            VALUES(#{review.inspectionId},#{review.reviewerId},#{review.humanVerdict},#{review.correctedLevel},
              #{review.reviewNote},#{sync},#{previous},#{result})
            """)
    void appendReview(@Param("review") AiReviewFeedback review, @Param("sync") boolean sync,
                      @Param("previous") String previous, @Param("result") String result);

    @Select("""
            SELECT r.ingredient_id, r.proportion, r.dosage_mg, r.is_raw, i.name, i.category, i.hazard_level,
                   i.purine_level, i.glycemic_index, i.common_allergen, i.allergen_code, i.clinical_tags, i.additive_e_number
            FROM dish_ingredient_relation r LEFT JOIN food_ingredient i ON i.id=r.ingredient_id
            WHERE r.dish_id=#{dishId} ORDER BY r.ingredient_id,r.is_raw,r.proportion,r.dosage_mg
            """)
    List<Map<String, Object>> recipeEvidence(@Param("dishId") Long dishId);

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
            @Param("matchedStallIds") List<Long> matchedStallIds,
            @Param("demo") boolean demo,
            @Param("inspectionId") Long inspectionId
    );

    Map<String, Object> selectOverviewCounts();

    Map<String, Object> selectOverviewCountsByDomain(@Param("dataDomain") String dataDomain);

    Map<String, Object> selectDemoCounts(@Param("dataDomain") String dataDomain);

    List<Map<String, Object>> selectDemoPriorityRows(@Param("dataDomain") String dataDomain);

    Map<String, Object> selectDomainBreakdownCounts();

    List<Map<String, Object>> selectRecentPendingSummary(@Param("limit") int limit);

    List<Map<String, Object>> selectRecentPendingSummaryByDomain(@Param("dataDomain") String dataDomain, @Param("limit") int limit);
}
