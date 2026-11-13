package com.campus.foodsurveillance.controller;

import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.dto.PersonalCheckDTO;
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

    @Operation(summary = "个性化预警综合评估", description = "输入消费者ID与选购菜品，毫秒级比对致敏原、痛风高嘌呤、高GI糖负荷及化学相克，返回红黄橙绿四级预警响应")
    @PostMapping("/evaluate")
    public Result<PersonalWarningResultVO> evaluate(@Valid @RequestBody PersonalCheckDTO dto) {
        if (dto.getUserId() == null || dto.getDishIds() == null || dto.getDishIds().isEmpty()) {
            return Result.error(400, "用户ID和选购菜品列表不能为空");
        }
        try {
            PersonalWarningResultVO vo = personalWarningService.evaluatePersonalWarning(dto);
            return Result.success("个性化预警评估完成", vo);
        } catch (Exception e) {
            return Result.error(e.getMessage());
        }
    }

    @Operation(summary = "查询用户历史预警记录", description = "根据消费者ID获取历史就餐拦截记录与急救建议档案")
    @GetMapping("/history/{userId}")
    public Result<List<PersonalWarningLog>> getHistory(@Parameter(description = "消费者用户ID", required = true) @PathVariable Long userId) {
        return Result.success(personalWarningService.getUserWarningHistory(userId));
    }
}
