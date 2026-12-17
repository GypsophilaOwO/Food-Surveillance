package com.campus.foodsurveillance.trace;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.math.BigDecimal;
import java.util.List;

public final class IncidentCommand {
    private IncidentCommand() {}
    public enum Action { DISPATCH, REFRESH, SIGN, SUBMIT, APPROVE, RETURN, CLOSE, CANCEL, REOPEN, RELEASE, HOLD,
                         NOTICE, PUBLISH, WITHDRAW, RECONCILE }

    public record Selection(@NotEmpty @Size(max=30) List<@NotNull @Positive Long> lotIds,
                            @Positive Long inspectionId) {}
    public record Create(@NotEmpty @Size(max=30) List<@NotNull @Positive Long> lotIds,
                         @NotBlank @Size(max=120) String title, @NotBlank @Size(max=80) String origin,
                         @NotBlank @Size(max=80) String owner, @NotBlank @Size(max=600) String clue,
                         @NotBlank @Size(max=64) String digest,
                         @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
                         @Positive Long inspectionId) {
        public Create(List<Long> lotIds, String title, String origin, String owner, String clue, String digest) {
            this(lotIds, title, origin, owner, clue, digest, null);
        }
    }
    public record Count(@NotNull @Positive Long receiptId,
                        @NotNull @PositiveOrZero @Digits(integer=12,fraction=3) BigDecimal counted,
                        @NotNull @PositiveOrZero @Digits(integer=12,fraction=3) BigDecimal isolated,
                        @Size(max=300) String difference) {}
    public record Check(@NotNull @Positive Long runId, @NotBlank @Size(max=300) String basis) {}
    public record Evidence(@NotNull List<@Valid @NotNull Count> lines,
                           @NotNull List<@Valid @NotNull Check> excluded,
                           @Size(max=2800000) String image) {}
    public record HistoryUse(@Positive long runId, @Positive long receiptId,
                             @NotNull @Positive @Digits(integer=12,fraction=3) BigDecimal quantity) {}
    public record Change(@NotNull Action action, @Min(1) int version, @NotBlank @Size(max=600) String reason,
                         @Positive Long stallId, @Positive Long lotId, @Size(max=64) String digest,
                         @Valid Evidence evidence, @Size(max=600) String content, @Size(max=100) String contact,
                         @Positive Long noticeId, @Min(1) @Max(720) Integer dueHours, @Valid HistoryUse history) {}
}
