package com.campus.foodsurveillance.controller;

import com.campus.foodsurveillance.annotation.RequireRole;
import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.service.impl.InspectionEvidenceService;
import com.campus.foodsurveillance.vo.InspectionEvidenceVO;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletResponse;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequiredArgsConstructor
@RequestMapping("/ai-governance")
@Tag(name = "10. AI风控策略与业务风险治理")
public class InspectionEvidenceController {
    private final InspectionEvidenceService evidence;

    @GetMapping("/inspections/{id}/evidence")
    @RequireRole({"ADMIN", "STALL_STAFF"})
    @Operation(summary = "查看单次巡检的建档依据、人工复核历史、记账与关联供餐")
    public Result<InspectionEvidenceVO> detail(@PathVariable("id") long id, HttpServletResponse response) {
        response.setHeader("Cache-Control", "private, no-store");
        return Result.success(evidence.read(id));
    }
}
