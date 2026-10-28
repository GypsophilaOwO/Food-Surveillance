package com.campus.foodsurveillance.service;

import com.baomidou.mybatisplus.extension.service.IService;
import com.campus.foodsurveillance.dto.DishCheckDTO;
import com.campus.foodsurveillance.model.HazardInspectionLog;
import com.campus.foodsurveillance.vo.DishSafetyReportVO;
import com.campus.foodsurveillance.vo.ModelMetricsVO;

import java.util.List;

public interface MlInspectionService extends IService<HazardInspectionLog> {
    /**
     * 执行菜品安全隐患排查与机器学习评级并持久化到巡检日志
     */
    DishSafetyReportVO inspectAndLog(DishCheckDTO dto);

    /**
     * 获取机器学习模型的准确率、版本、特征权重等指标
     */
    ModelMetricsVO getModelMetrics();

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
}
