package com.campus.foodsurveillance.controller;

import com.campus.foodsurveillance.annotation.OwnerChange;

import com.campus.foodsurveillance.annotation.RequireRole;
import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.trace.TraceCommand.*;
import com.campus.foodsurveillance.trace.TraceQueries;
import com.campus.foodsurveillance.trace.TraceService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/trace")
@RequiredArgsConstructor
@Tag(name="原料批次与供餐追溯")
public class TraceController {
    private final TraceService service;
    private final TraceQueries queries;

    @GetMapping("/landing")
    @RequireRole({"ADMIN"})
    @Operation(summary="仅在正式账本空白且有模拟批次时推荐演练")
    public Result<Ledger> landing() {
        return Result.success(queries.landing());
    }

    @GetMapping("/summary")
    @Operation(summary="按菜品、日期和餐次查看正式供餐摘要")
    public Result<List<Map<String,Object>>> summary(@RequestParam long dishId,@RequestParam LocalDate day,
                                                   @RequestParam Meal meal) {
        return Result.success(queries.publicSummary(dishId,day,meal));
    }

    @GetMapping("/{source}/options")
    @RequireRole({"ADMIN","STALL_STAFF","DEMO_READER"})
    @Operation(summary="门店、供应商与原料单位")
    public Result<Map<String,Object>> options(@PathVariable Ledger source) {
        return Result.success(queries.options(source));
    }

    @GetMapping("/{source}/stats")
    @RequireRole({"ADMIN","STALL_STAFF","DEMO_READER"})
    @Operation(summary="按供餐场景汇总记录与现场复核")
    public Result<Map<String,Object>> stats(@PathVariable Ledger source,
            @RequestParam(required=false) Long stallId) {
        return Result.success(queries.stats(source,stallId));
    }

    @GetMapping("/{source}/lots")
    @RequireRole({"ADMIN","STALL_STAFF","DEMO_READER"})
    @Operation(summary="按批号、供应商或原料翻查批次")
    public Result<Map<String,Object>> lots(@PathVariable Ledger source,
            @RequestParam(required=false) Long stallId,
            @RequestParam(defaultValue="") String q,
            @RequestParam(defaultValue="all") String status,
            @RequestParam(defaultValue="1") int page) {
        return Result.success(queries.lots(source,stallId,q,status,page));
    }

    @GetMapping("/FIELD/inspection-candidates/{inspectionId}")
    @RequireRole({"ADMIN"})
    @Operation(summary="查找现场巡检同店、同菜、同日的未关联锅次，仅供人工核对")
    public Result<List<Map<String,Object>>> candidates(@PathVariable long inspectionId) {
        return Result.success(queries.candidates(inspectionId));
    }

    @GetMapping("/{source}/runs")
    @RequireRole({"ADMIN","STALL_STAFF","DEMO_READER"})
    @Operation(summary="按日期、场景与门店查询供餐锅次")
    public Result<Map<String,Object>> runs(@PathVariable Ledger source,
            @RequestParam(required=false) Long stallId,
            @RequestParam(defaultValue="") String q,
            @RequestParam(required=false) LocalDate day,
            @RequestParam(required=false) Scene scene,
            @RequestParam(defaultValue="false") boolean pending,
            @RequestParam(defaultValue="1") int page) {
        return Result.success(queries.runs(source,stallId,q,day,scene,pending,page));
    }

    @GetMapping("/{source}/kitchen")
    @RequireRole({"ADMIN","STALL_STAFF"})
    @Operation(summary="门店在售菜谱与可用验收单")
    public Result<Map<String,Object>> kitchen(@PathVariable Ledger source,
            @RequestParam long stallId) {
        return Result.success(queries.kitchen(source,stallId));
    }

    @GetMapping("/{source}/lots/{id}")
    @RequireRole({"ADMIN","STALL_STAFF","DEMO_READER"})
    @Operation(summary="从批次追溯投料、供餐及待核实范围")
    public Result<Map<String,Object>> lot(@PathVariable Ledger source,
            @PathVariable long id) {
        return Result.success(queries.lot(source,id));
    }

    @GetMapping("/{source}/runs/{id}")
    @RequireRole({"ADMIN","STALL_STAFF","DEMO_READER"})
    @Operation(summary="从锅次反查实际用量、验收单和批次")
    public Result<Map<String,Object>> run(@PathVariable Ledger source,
            @PathVariable long id) {
        return Result.success(queries.run(source,id));
    }

    @PostMapping("/{source}/suppliers")
    @RequireRole({"ADMIN"})
    @Operation(summary="登记供应商")
    @OwnerChange(OwnerChange.Kind.SUPPLIER_CREATE)
    public Result<Long> supplier(@PathVariable Ledger source,
            @RequestHeader(value="Idempotency-Key",required=false) String key, @Valid @RequestBody Supplier body) {
        return Result.success(service.supplier(source,key,body));
    }

    @PostMapping("/{source}/suppliers/{id}/state")
    @RequireRole({"ADMIN"})
    @Operation(summary="启停供应商")
    @OwnerChange(OwnerChange.Kind.SUPPLIER_STATE)
    public Result<Long> supplierState(@PathVariable Ledger source, @PathVariable long id,
            @RequestHeader(value="Idempotency-Key",required=false) String key, @Valid @RequestBody Switch body) {
        return Result.success(service.supplierState(source,key,id,body));
    }

    @PostMapping("/{source}/receipts")
    @RequireRole({"ADMIN","STALL_STAFF"})
    @Operation(summary="到货验收与登记批号")
    @OwnerChange(OwnerChange.Kind.RECEIVE)
    public Result<Long> receive(@PathVariable Ledger source,
            @RequestHeader(value="Idempotency-Key",required=false) String key, @Valid @RequestBody Receipt body) {
        return Result.success(service.receive(source,key,body));
    }

    @PostMapping("/{source}/receipts/import")
    @RequireRole({"ADMIN","STALL_STAFF"})
    @Operation(summary="按外部行号幂等导入验收单，整批成功或回滚")
    @OwnerChange(OwnerChange.Kind.RECEIPTS_IMPORT)
    public Result<Long> importReceipts(@PathVariable Ledger source,
            @RequestHeader(value="Idempotency-Key",required=false) String key, @Valid @RequestBody ImportBatch body) {
        return Result.success(service.importReceipts(source,key,body));
    }

    @PostMapping("/{source}/receipts/{id}/transfer")
    @RequireRole({"ADMIN"})
    @Operation(summary="将原料从一个门店调拨至另一个门店")
    @OwnerChange(OwnerChange.Kind.TRANSFER)
    public Result<Long> transfer(@PathVariable Ledger source, @PathVariable long id,
            @RequestHeader(value="Idempotency-Key",required=false) String key, @Valid @RequestBody Movement body) {
        return Result.success(service.move(source,key,id,body,true));
    }

    @PostMapping("/{source}/receipts/{id}/return")
    @RequireRole({"ADMIN","STALL_STAFF"})
    @Operation(summary="退回未消耗的原料")
    @OwnerChange(OwnerChange.Kind.RETURN_STOCK)
    public Result<Long> returnStock(@PathVariable Ledger source, @PathVariable long id,
            @RequestHeader(value="Idempotency-Key",required=false) String key, @Valid @RequestBody Movement body) {
        return Result.success(service.move(source,key,id,body,false));
    }

    @PostMapping("/{source}/lots/{id}/state")
    @RequireRole({"ADMIN"})
    @Operation(summary="暂停或恢复批次领用")
    @OwnerChange(OwnerChange.Kind.LOT_STATE)
    public Result<Long> lotState(@PathVariable Ledger source, @PathVariable long id,
            @RequestHeader(value="Idempotency-Key",required=false) String key, @Valid @RequestBody Switch body) {
        return Result.success(service.lotState(source,key,id,body));
    }

    @PostMapping("/{source}/lots/{id}/confirm")
    @RequireRole({"ADMIN"})
    @Operation(summary="补证外包装批号")
    @OwnerChange(OwnerChange.Kind.LOT_CONFIRM)
    public Result<Long> confirm(@PathVariable Ledger source, @PathVariable long id,
            @RequestHeader(value="Idempotency-Key",required=false) String key, @Valid @RequestBody Confirm body) {
        return Result.success(service.confirm(source,key,id,body));
    }

    @PostMapping("/{source}/runs")
    @RequireRole({"ADMIN","STALL_STAFF"})
    @Operation(summary="登记供餐与实际投料")
    @OwnerChange(OwnerChange.Kind.SERVE)
    public Result<Long> serve(@PathVariable Ledger source,
            @RequestHeader(value="Idempotency-Key",required=false) String key, @Valid @RequestBody Serving body) {
        return Result.success(service.serve(source,key,body));
    }

    @PostMapping("/{source}/runs/{id}/revise")
    @RequireRole({"ADMIN","STALL_STAFF"})
    @Operation(summary="按版本补录或更正投料")
    @OwnerChange(OwnerChange.Kind.RUN_REVISE)
    public Result<Long> revise(@PathVariable Ledger source, @PathVariable long id,
            @RequestHeader(value="Idempotency-Key",required=false) String key, @Valid @RequestBody Correction body) {
        return Result.success(service.revise(source,key,id,body));
    }

    @PostMapping("/{source}/runs/{id}/review")
    @RequireRole({"ADMIN"})
    @Operation(summary="关联正式现场巡检单")
    @OwnerChange(OwnerChange.Kind.RUN_REVIEW)
    public Result<Long> linkReview(@PathVariable Ledger source, @PathVariable long id,
            @RequestHeader(value="Idempotency-Key",required=false) String key, @Valid @RequestBody Review body) {
        return Result.success(service.linkReview(source,key,id,body));
    }
}
