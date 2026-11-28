package com.campus.foodsurveillance.controller;

import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.dto.DishCheckDTO;
import com.campus.foodsurveillance.dto.MultiDishCrossCheckDTO;
import com.campus.foodsurveillance.model.CrossHazardRule;
import com.campus.foodsurveillance.service.CrossHazardDetectionService;
import com.campus.foodsurveillance.mapper.CrossHazardRuleMapper;
import com.campus.foodsurveillance.vo.CrossHazardDetailVO;
import com.campus.foodsurveillance.vo.DishSafetyReportVO;
import com.campus.foodsurveillance.vo.OcrScanResultVO;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.util.List;

/**
 * 成分交叉隐患检测核心接口
 */
@Tag(name = "6. 食品成分交叉隐患检测", description = "单食品成分相克、跨食品同餐搭配生化冲突笛卡尔积扫描与毒理分析")
@RestController
@RequestMapping("/cross-hazard")
@RequiredArgsConstructor
public class CrossHazardController {

    private final CrossHazardDetectionService crossHazardDetectionService;
    private final CrossHazardRuleMapper crossHazardRuleMapper;

    @Operation(summary = "查询成分交叉毒理规则库", description = "获取系统内置的所有化学配伍禁忌、毒素叠加及生化冲突知识库")
    @GetMapping("/rules")
    public Result<List<CrossHazardRule>> listRules() {
        return Result.success(crossHazardRuleMapper.selectList(null));
    }

    @Operation(summary = "单食品成分交叉检测与机器学习隐患分析", description = "针对单道菜品的多成分进行配对碰撞扫描，输出毒理机制与 AI 预测风险等级")
    @PostMapping("/inspect-dish")
    public Result<DishSafetyReportVO> inspectDish(@Valid @RequestBody DishCheckDTO dto) {
        if (dto.getDishId() == null) {
            return Result.error(400, "菜品ID不能为空");
        }
        DishSafetyReportVO report = crossHazardDetectionService.inspectDish(dto);
        return Result.success("成分交叉检测完成", report);
    }

    @Operation(summary = "跨食品同餐搭配交叉相克检测", description = "消费者同时选购多道菜品时，汇聚全部原料进行笛卡尔积交叉扫描，拦截同餐相克反应（如海鲜+腌肉合成亚硝胺）")
    @PostMapping("/detect-multi-dish")
    public Result<List<CrossHazardDetailVO>> detectMultiDish(@Valid @RequestBody MultiDishCrossCheckDTO dto) {
        if (dto.getDishIds() == null || dto.getDishIds().size() < 2) {
            return Result.error(400, "跨菜品检测至少需要选择两个菜品");
        }
        List<CrossHazardDetailVO> details = crossHazardDetectionService.detectMultiDishCrossHazards(dto);
        return Result.success("跨菜品成分碰撞检测完成", details);
    }

    @Operation(summary = "配料表/食品包装拍照 OCR 一键扫雷", description = "上传配料表图片后离线 OCR 提取配料并送入 PyTorch 评估风险、致敏原与 NOVA 分级")
    @PostMapping(value = "/scan-label-image", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public Result<OcrScanResultVO> scanLabelImage(@RequestPart("file") MultipartFile file) {
        try {
            return Result.success("配料表 OCR 识图风险研判完成", crossHazardDetectionService.scanLabelImage(file));
        } catch (IllegalStateException e) {
            return Result.error(413, e.getMessage());
        } catch (IllegalArgumentException e) {
            return Result.error(400, e.getMessage());
        } catch (Exception e) {
            return Result.error(e.getMessage());
        }
    }
}
