package com.campus.foodsurveillance.controller;

import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.dto.PersonalCheckDTO;
import com.campus.foodsurveillance.model.PersonalWarningLog;
import com.campus.foodsurveillance.service.PersonalWarningService;
import com.campus.foodsurveillance.vo.PersonalWarningResultVO;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

import java.util.List;

/**
 * 消费者个性化饮食食品安全预警接口
 */
@RestController
@RequestMapping("/warning")
@RequiredArgsConstructor
public class PersonalWarningController {

    private final PersonalWarningService personalWarningService;

    /**
     * 用户个性化食品安全危险预警评估 (结合过敏原、基础疾病、多食品成分交叉及机器学习推断)
     */
    @PostMapping("/evaluate")
    public Result<PersonalWarningResultVO> evaluate(@RequestBody PersonalCheckDTO dto) {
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

    /**
     * 查询用户个人的历史预警记录
     */
    @GetMapping("/history/{userId}")
    public Result<List<PersonalWarningLog>> getHistory(@PathVariable Long userId) {
        return Result.success(personalWarningService.getUserWarningHistory(userId));
    }
}
