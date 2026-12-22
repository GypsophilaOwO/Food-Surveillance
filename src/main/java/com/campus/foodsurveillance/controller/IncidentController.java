package com.campus.foodsurveillance.controller;

import com.campus.foodsurveillance.annotation.OwnerChange;

import com.campus.foodsurveillance.annotation.RequireRole;
import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.trace.IncidentCommand.*;
import com.campus.foodsurveillance.trace.IncidentQueries;
import com.campus.foodsurveillance.trace.IncidentRehearsal;
import com.campus.foodsurveillance.trace.IncidentService;
import com.campus.foodsurveillance.trace.TraceCommand.Ledger;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.web.bind.annotation.*;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/incidents/{source}")
@RequiredArgsConstructor
@Tag(name="事件处置与召回")
public class IncidentController {
    private final IncidentQueries queries;
    private final IncidentService service;
    private final IncidentRehearsal rehearsal;

    @PostMapping("/rehearsal")
    @RequireRole({"ADMIN"})
    @Operation(summary="仅在模拟账本初始化七组演练，保留已创建的进度")
    @OwnerChange(OwnerChange.Kind.REHEARSAL)
    public Result<IncidentRehearsal.Result> install(@PathVariable Ledger source) {
        return Result.success(rehearsal.install(source));
    }

    private void validateKey(String key) {
        if (key != null && key.regionMatches(true, 0, IncidentRehearsal.PREFIX, 0, IncidentRehearsal.PREFIX.length())) {
            throw new IllegalArgumentException("请勿使用系统演练操作号");
        }
    }

    @GetMapping
    @RequireRole({"ADMIN","STALL_STAFF","DEMO_READER"})
    @Operation(summary="当前账号可见的事件及门店任务进度")
    public Result<List<Map<String,Object>>> list(@PathVariable Ledger source) {
        return Result.success(queries.list(source));
    }

    @PostMapping("/preview")
    @RequireRole({"ADMIN"})
    @Operation(summary="按内部批次编号预览范围，不写入业务记录")
    public Result<Map<String,Object>> preview(@PathVariable Ledger source,@Valid @RequestBody Selection selection) {
        return Result.success(queries.preview(source,selection.lotIds(),selection.inspectionId()));
    }

    @PostMapping
    @RequireRole({"ADMIN"})
    @Operation(summary="人工立案并留存首次核对快照")
    @OwnerChange(OwnerChange.Kind.INCIDENT_CREATE)
    public Result<Long> create(@PathVariable Ledger source,@RequestHeader(value="Idempotency-Key",required=false) String key,
                               @Valid @RequestBody Create body) {
        validateKey(key);
        return Result.success(service.create(source,key,body));
    }

    @GetMapping("/{id}")
    @RequireRole({"ADMIN","STALL_STAFF","DEMO_READER"})
    @Operation(summary="查询事件、回执、历史范围与台账差异")
    public Result<Map<String,Object>> detail(@PathVariable Ledger source,@PathVariable long id,
                                            @RequestParam(required=false) Integer revision) {
        return Result.success(queries.detail(source,id,revision));
    }

    @PostMapping("/{id}/actions")
    @RequireRole({"ADMIN","STALL_STAFF"})
    @Operation(summary="按版本派发、签收、回执、复核、结案、调整限制和审批公告")
    @OwnerChange(OwnerChange.Kind.INCIDENT_CHANGE)
    public Result<Long> change(@PathVariable Ledger source,@PathVariable long id,
                               @RequestHeader(value="Idempotency-Key",required=false) String key,@Valid @RequestBody Change body) {
        validateKey(key);
        return Result.success(service.change(source,id,key,body));
    }

    @GetMapping("/{id}/receipts/{receipt}/image")
    @RequireRole({"ADMIN","STALL_STAFF"})
    @Operation(summary="按所属门店读取回执图片")
    public Result<IncidentQueries.Picture> picture(@PathVariable Ledger source,@PathVariable long id,
                                                    @PathVariable long receipt,HttpServletResponse response) {
        response.setHeader("Cache-Control","no-store");
        return Result.success(queries.picture(source,id,receipt));
    }
}
