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
@Tag(name = "7. 消费者个性化饮食预警", description = "结合过敏原、基础疾病、多食品成分交叉及机器学习推断的四级红绿灯预警")
@RestController
@RequestMapping("/warning")
@RequiredArgsConstructor
public class PersonalWarningController {

    private final PersonalWarningService personalWarningService;

    @Operation(summary = "个性化预警综合评估", description = "输入消费者ID与选购菜品，仅本人或 ADMIN 可触发评估")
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
            return Result.success("个性化预警评估完成", vo);
        } catch (ResourceNotFoundException e) {
            throw e;
        } catch (AccessDeniedException e) {
            return Result.error(403, e.getMessage());
        } catch (Exception e) {
            return Result.error(e.getMessage());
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
