package com.campus.foodsurveillance.controller;

import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.service.DevicePasskeys;
import com.campus.foodsurveillance.service.OwnerDevices;
import com.campus.foodsurveillance.service.SiteAccounts;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.dao.DataAccessException;
import org.springframework.web.bind.annotation.*;

import java.util.concurrent.Callable;

@RestController
@ConditionalOnProperty(name="food.public-site", havingValue="true")
@RequestMapping("/auth/passkey")
@RequiredArgsConstructor
public class PasskeyController {
    private final DevicePasskeys web;
    private final OwnerDevices devices;
    private final SiteAccounts accounts;
    private final HttpServletRequest request;

    public record Approval(String permit) {
        @Override public String toString() { return "Approval[redacted]"; }
    }

    @PostMapping("/start")
    public Result<?> start() { return call(devices::start); }

    @PostMapping("/enroll")
    public Result<?> enroll(@RequestBody Approval approval) { return call(() -> devices.enroll(approval.permit())); }

    @PostMapping("/prove")
    public Result<?> prove(@RequestBody DevicePasskeys.Proof proof) { return call(() -> devices.prove(proof)); }

    @PostMapping("/finish")
    public Result<?> finish(@RequestBody DevicePasskeys.Proof proof) { return call(() -> devices.finish(proof)); }

    private Result<?> call(Callable<?> operation) {
        try {
            web.checkOrigin(request.getHeader("Origin"));
            return Result.success(operation.call());
        } catch (DataAccessException unavailable) {
            return Result.error(503,"暂时无法核验通行密钥，请稍后再试");
        } catch (Exception rejected) {
            accounts.record(SiteAccounts.Action.KEY_FAILED,1L);
            return Result.error(403, rejected instanceof DevicePasskeys.Denied
                    ? rejected.getMessage() : "通行密钥验证失败，请检查设备或重新发起绑定");
        }
    }
}
