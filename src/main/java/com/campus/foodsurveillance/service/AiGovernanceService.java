package com.campus.foodsurveillance.service;

import com.campus.foodsurveillance.dto.AiPolicyUpdateDTO;
import com.campus.foodsurveillance.dto.AiReviewSubmitDTO;
import com.campus.foodsurveillance.dto.BatchRiskScanDTO;
import com.campus.foodsurveillance.model.AiPolicyConfig;
import com.campus.foodsurveillance.model.AiReviewFeedback;
import com.campus.foodsurveillance.vo.ReviewQueuePageVO;
import com.campus.foodsurveillance.vo.ReviewLearningVO;

import java.util.List;
import java.util.Map;

public interface AiGovernanceService {

    AiPolicyConfig getActivePolicy();

    AiPolicyConfig updatePolicy(AiPolicyUpdateDTO dto);

    Map<String, Object> getBusinessAnalytics(String dataDomain);

    Map<String, Object> runScenarioBatchScan(BatchRiskScanDTO dto);

    List<Map<String, Object>> getReviewQueue(String dataDomain, Long stallId, Integer limit);

    ReviewQueuePageVO getReviewQueuePage(
            long page,
            long size,
            String dataDomain,
            Long stallId,
            String reviewStatus,
            String keyword
    );

    AiReviewFeedback submitReviewFeedback(AiReviewSubmitDTO dto);

    ReviewLearningVO reviewLearning();
}
