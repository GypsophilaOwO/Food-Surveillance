package com.campus.foodsurveillance.controller;

import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.dto.PersonalCheckDTO;
import com.campus.foodsurveillance.exception.AccessDeniedException;
import com.campus.foodsurveillance.exception.ResourceNotFoundException;
import com.campus.foodsurveillance.model.PersonalWarningLog;
import com.campus.foodsurveillance.service.PersonalWarningService;
import com.campus.foodsurveillance.vo.PersonalWarningResultVO;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

import java.util.List;

/**
 * 消费者个性化饮食食品安全预警接口
 */
@Tag(name = "7. 消费者个性化饮食预警", description = "结合本人/家庭成员档案、GB 7718 与自定义过敏原清洗、ICD-10 慢病、NMPA 64 条临床药食冲突、多菜交叉与单餐定量营养估算的四级预警")
@RestController
@RequestMapping("/warning")
@RequiredArgsConstructor
public class PersonalWarningController {

    private final PersonalWarningService personalWarningService;

    @Operation(summary = "个性化预警综合评估", description = "输入消费者ID、可选家庭成员ID(memberId)与选购菜品，输出四级预警、NMPA 药食冲突及单餐热量/钠/糖定量汇总（仅本人或 ADMIN 可触发）")
    @PostMapping("/evaluate")
    public Result<PersonalWarningResultVO> evaluate(@Valid @RequestBody PersonalCheckDTO dto) {
        if (dto.getUserId() == null || dto.getDishIds() == null || dto.getDishIds().isEmpty()) {
            return Result.error(400, "用户ID和选购菜品列表不能为空");
        }
        if (!UserContext.isSelfOrAdmin(dto.getUserId())) {
            return Result.error(403, "仅允许对本人账号发起餐饮安全评估");
        }
        try {
            PersonalWarningResultVO vo = personalWarningService.evaluatePersonalWarning(dto);
            return Result.success(vo.isHistorySaved() ? "个性化预警评估完成" : "评估完成，历史记录未保存", vo);
        } catch (ResourceNotFoundException e) {
            throw e;
        } catch (AccessDeniedException e) {
            return Result.error(403, e.getMessage());
        } catch (IllegalArgumentException e) {
            return Result.error(400, e.getMessage());
        }
    }

    @Operation(summary = "查询用户历史预警记录", description = "仅本人或 ADMIN 可查看个人预警历史")
    @GetMapping("/history/{userId}")
    public Result<List<PersonalWarningLog>> getHistory(@Parameter(description = "消费者用户ID", required = true) @PathVariable Long userId) {
        if (!UserContext.isSelfOrAdmin(userId)) {
            return Result.error(403, "无权查看其他用户的历史预警流水");
        }
        return Result.success(personalWarningService.getUserWarningHistory(userId));
    }
}
