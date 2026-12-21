package com.campus.foodsurveillance.service;

import com.baomidou.mybatisplus.extension.service.IService;
import com.campus.foodsurveillance.dto.DishCheckDTO;
import com.campus.foodsurveillance.dto.StallInspectionCheckDTO;
import com.campus.foodsurveillance.dto.StallInspectionWorkOrderDTO;
import com.campus.foodsurveillance.model.HazardInspectionLog;
import com.campus.foodsurveillance.vo.DishSafetyReportVO;
import com.campus.foodsurveillance.vo.MlPredictionResultVO;
import com.campus.foodsurveillance.vo.ModelMetricsVO;
import com.campus.foodsurveillance.vo.PageResultVO;

import java.util.List;
import java.util.Map;

public interface MlInspectionService extends IService<HazardInspectionLog> {
    /**
     * 执行菜品安全隐患排查与深度学习评级并持久化到巡检日志
     */
    DishSafetyReportVO inspectAndLog(DishCheckDTO dto);

    /**
     * 调用 NYC + Chicago 联合巡检 PyTorch 模型对餐饮档口现场巡检情况进行多模态评估
     */
    MlPredictionResultVO evaluateStallInspection(StallInspectionCheckDTO dto);

    /**
     * 获取真实档口历史巡检画像与自动填充评估参数
     */
    Map<String, Object> getStallInspectionProfile(Long stallId);

    /**
     * 将现场语义研判结论一键转派为正式整改/巡检工单并联动档口卫生分
     */
    Map<String, Object> createWorkOrderFromEvaluation(StallInspectionWorkOrderDTO dto);

    /**
     * 获取深度学习模型准确率、训练收敛曲线、多模型对比基准与特征注意力指标
     */
    ModelMetricsVO getModelMetrics();

    /**
     * 获取 PyTorch 深度学习微服务健康状态
     */
    Map<String, Object> getDlServiceHealth();

    /**
     * 获取待整改或有隐患的巡检记录列表
     */
    List<HazardInspectionLog> getPendingInspections();

    /**
     * 档口商家/管理员提交整改记录
     */
    boolean updateRectification(Long inspectionId, String status, String remark);

    /**
     * 多表联查：查询隐患巡检排查记录、食品详情与所属餐饮商户信息
     */
    com.campus.foodsurveillance.common.Result<List<java.util.Map<String, Object>>> listInspectionDetails(Long stallId, String status, String level, String keyword);
    com.campus.foodsurveillance.common.Result<List<java.util.Map<String, Object>>> listInspectionDetails(Long stallId, String status, String level, String keyword, String dataDomain);

    PageResultVO<Map<String, Object>> listInspectionDetailsPage(long page, long size, Long stallId, String status, String level, String keyword);
    default PageResultVO<Map<String, Object>> listInspectionDetailsPage(long page, long size, Long stallId,
            String status, String level, String keyword, String dataDomain) {
        return listInspectionDetailsPage(page, size, stallId, status, level, keyword, dataDomain, false, null);
    }
    PageResultVO<Map<String, Object>> listInspectionDetailsPage(long page, long size, Long stallId,
            String status, String level, String keyword, String dataDomain, boolean demo, Long inspectionId);

    Map<String, Object> getOverviewStats();
    Map<String, Object> getOverviewStats(String dataDomain);
}
