package com.campus.foodsurveillance.trace;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;

/** id 为业务单据主键，requestId 为调用方重试时复用的幂等号。 */
public final class TraceCommand {
    private TraceCommand() {}

    public enum Ledger { FIELD, DEMO }
    public enum Scene { CAMPUS, RESTAURANT, DELIVERY, COMMUNITY, CATERING, CENTRAL, RETAIL, OTHER }
    public enum Meal { 早餐, 午餐, 晚餐, 夜宵, 全天, 加餐, 配送 }
    public enum Unit { 枚, 克, 千克, 毫升, 升, 件, 袋 }

    public record Supplier(@NotBlank @Size(max=48) String code, @NotBlank @Size(max=120) String name) {}
    public record Switch(@NotNull Boolean enabled, @NotBlank @Size(max=300) String reason) {}
    public record Confirm(@NotBlank @Size(max=100) String externalCode, @NotBlank @Size(max=300) String reason) {}
    public record Receipt(@NotNull Long stallId, @NotNull Long supplierId, @NotNull Long ingredientId,
                          @Size(max=100) String externalCode, @NotBlank @Size(max=120) String ticket,
                          @NotNull LocalDateTime receivedAt, @NotNull Boolean accepted, @NotNull Unit unit,
                          @NotNull @Positive @Digits(integer=12,fraction=3) BigDecimal quantity) {}
    public record ImportLine(@NotBlank @Pattern(regexp="[A-Za-z0-9_.:-]{1,60}") String lineKey,
                             @NotNull @Valid Receipt receipt) {}
    public record ImportBatch(@NotNull Ledger ledger,
                              @NotEmpty @Size(max=100) List<@NotNull @Valid ImportLine> lines) {}
    public record Movement(@NotNull @Positive @Digits(integer=12,fraction=3) BigDecimal quantity,
                           Long destination, @NotBlank @Size(max=120) String ticket,
                           @NotNull LocalDateTime occurredAt, @NotBlank @Size(max=300) String reason) {}
    public record Usage(@NotNull Long receiptId, @NotNull @Positive @Digits(integer=12,fraction=3) BigDecimal quantity) {}
    public record Serving(@NotNull Long stallId, @NotNull Long dishId, @NotNull Scene scene,
                          @NotNull Meal meal, @NotBlank @Size(max=32) String pot,
                          @NotNull LocalDateTime startsAt, @NotNull LocalDateTime endsAt,
                          @NotNull Boolean complete, @NotNull @Size(max=150) List<@NotNull @Valid Usage> items) {}
    public record Correction(@NotNull Integer revision, @NotNull Boolean complete,
                             @NotNull @Size(max=150) List<@NotNull @Valid Usage> items,
                             @NotBlank @Size(max=300) String reason) {}
    public record Review(Long inspectionId, @NotBlank @Size(max=300) String reason) {}
}
