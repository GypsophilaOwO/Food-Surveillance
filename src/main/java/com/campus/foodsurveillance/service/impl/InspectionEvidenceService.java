package com.campus.foodsurveillance.service.impl;

import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.exception.AccessDeniedException;
import com.campus.foodsurveillance.exception.ResourceNotFoundException;
import com.campus.foodsurveillance.mapper.HazardInspectionLogMapper;
import com.campus.foodsurveillance.vo.InspectionEvidenceVO;
import com.campus.foodsurveillance.vo.InspectionEvidenceVO.*;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Set;

import static com.campus.foodsurveillance.service.impl.InspectionSnapshot.*;

@Service
@RequiredArgsConstructor
public class InspectionEvidenceService {
    private final JdbcTemplate db;
    private final HazardInspectionLogMapper inspections;

    private record Entry(long stallId, long dishId, String source, LocalDateTime createdAt, String stall,
                         String dish, String status, String effectiveLevel, String remark, BigDecimal confidence,
                         BigDecimal score, String feedbackGrade, LegacyFeedback feedback, Debits debits,
                         InspectionSnapshot snapshot) {}

    // A concurrent adjudication must be seen either before or after all its writes.
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public InspectionEvidenceVO read(long id) {
        boolean admin = UserContext.isAdmin();
        Long stall = admin ? null : UserContext.getCurrentStallId();
        if (UserContext.getCurrentUserId() == null || (!admin && !UserContext.canManageStall(stall))) {
            throw new AccessDeniedException("仅监管员及绑定门店的工作人员可查阅巡检依据");
        }
        if (id <= 0) throw new IllegalArgumentException("巡检编号必须为正数");
        Entry entry = load(id, stall);
        String source = entry.source;
        if (source == null || source.isBlank()) {
            if (inspections.isDemoRecord(id)) throw unavailable();
            source = "LEGACY";
        } else if (!Set.of("ON_SITE", "DISH", "BATCH").contains(source)) {
            throw unavailable();
        }

        List<Review> reviews = db.query("""
                SELECT h.id,h.reviewed_at,u.real_name,h.human_verdict,h.corrected_level,h.review_note,
                       h.sync_work_order,h.previous_status,h.resulting_status
                FROM inspection_review_history h LEFT JOIN sys_user u ON u.id=h.reviewer_id
                WHERE h.inspection_id=? ORDER BY h.reviewed_at,h.id
                """, (r, i) -> new Review(admin ? r.getLong("id") : null, r.getObject("reviewed_at", LocalDateTime.class),
                admin ? r.getString("real_name") : null, r.getString("human_verdict"),
                grade(r.getString("corrected_level")), r.getString("review_note"),
                r.getBoolean("sync_work_order"), r.getString("previous_status"), r.getString("resulting_status")), id);

        InspectionSnapshot saved = entry.snapshot;
        Judgment original = saved.judgment(entry.feedbackGrade, entry.effectiveLevel,
                entry.feedback != null || !reviews.isEmpty(), entry.score, entry.confidence,
                InspectionWorkflow.REVIEW.equals(entry.status));
        List<Rule> rules = saved.rules();
        return new InspectionEvidenceVO(id, source, entry.createdAt,
                first(text(saved.evidence, "stallName"), text(saved.report, "stallName"), entry.stall),
                first(text(saved.evidence, "dishName"), text(saved.report, "dishName"),
                        text(saved.evidence.path("input"), "dishName"), entry.dish),
                entry.status, grade(entry.effectiveLevel), entry.remark, saved.observation(), original, saved.decision(), rules,
                saved.ruleList.isArray() && (saved.ruleList.isEmpty() || !rules.isEmpty()),
                reviews, reviews.isEmpty() ? entry.feedback : null, entry.debits,
                "ON_SITE".equals(source) ? serving(id, entry) : null,
                admin ? inspections.reviewVersion(id) : null, saved.warnings);
    }

    private static ResourceNotFoundException unavailable() {
        return new ResourceNotFoundException("未找到可查阅的巡检工单");
    }

    private Entry load(long id, Long stall) {
        var entries = db.query("""
                SELECT h.stall_id,h.dish_id,h.inspection_source,h.create_time,h.inspection_status,
                       s.stall_name,d.dish_name,h.ml_predicted_level,h.rectification_remark,
                       h.ml_confidence,h.composite_risk_score,h.inspection_evidence,h.detected_rules,
                       a.risk_debit,a.rejection_debit,a.report_snapshot,f.ai_predicted_level,
                       f.id feedback_id,f.human_verdict,f.corrected_level,f.review_note,f.create_time reviewed_at
                FROM hazard_inspection_log h
                LEFT JOIN food_dish d ON d.id=h.dish_id AND d.stall_id=h.stall_id
                LEFT JOIN canteen_stall s ON s.id=h.stall_id
                LEFT JOIN inspection_accounting a ON a.inspection_id=h.id
                LEFT JOIN ai_review_feedback f ON f.inspection_id=h.id
                WHERE h.id=? AND (? IS NULL OR h.stall_id=?)
                """, (r, i) -> new Entry(r.getLong("stall_id"), r.getLong("dish_id"),
                r.getString("inspection_source"), r.getObject("create_time", LocalDateTime.class),
                r.getString("stall_name"), r.getString("dish_name"), r.getString("inspection_status"),
                r.getString("ml_predicted_level"), r.getString("rectification_remark"),
                r.getBigDecimal("ml_confidence"), r.getBigDecimal("composite_risk_score"),
                r.getString("ai_predicted_level"),
                r.getObject("feedback_id") == null ? null : new LegacyFeedback(
                        r.getObject("reviewed_at", LocalDateTime.class), r.getString("human_verdict"),
                        grade(r.getString("corrected_level")), r.getString("review_note")),
                r.getBigDecimal("risk_debit") == null ? null : new Debits(
                        r.getBigDecimal("risk_debit"), r.getBigDecimal("rejection_debit")),
                new InspectionSnapshot(r.getLong("dish_id"), r.getString("inspection_evidence"),
                        r.getString("report_snapshot"), r.getString("detected_rules"))), id, stall, stall);
        if (entries.isEmpty()) throw unavailable();
        return entries.get(0);
    }

    private Serving serving(long id, Entry entry) {
        if (entry.createdAt == null) return null;
        // trace_run.inspection_id is unique. A menu match or an estimated recipe is not evidence of use.
        record Run(long id, String scene, String meal, String pot, LocalDateTime start, boolean complete) {}
        var runs = db.query("""
                SELECT id,scene,meal,pot,starts_at,complete FROM trace_run
                WHERE inspection_id=? AND source='FIELD' AND stall_id=? AND dish_id=? AND served_on=?
                """, (r, i) -> new Run(r.getLong("id"), r.getString("scene"), r.getString("meal"),
                r.getString("pot"), r.getObject("starts_at", LocalDateTime.class), r.getBoolean("complete")),
                id, entry.stallId, entry.dishId, entry.createdAt.toLocalDate());
        if (runs.isEmpty()) return null;
        Run run = runs.get(0);
        List<Lot> lots = db.query("""
                SELECT l.id,l.code,l.ingredient_name,SUM(u.quantity) used_qty,m.unit
                FROM trace_usage u
                JOIN trace_receipt r ON r.id=u.receipt_id AND r.source=u.source AND r.stall_id=?
                JOIN trace_lot l ON l.id=r.lot_id AND l.source=r.source
                JOIN trace_material m ON m.source=l.source AND m.ingredient_id=l.ingredient_id
                WHERE u.source='FIELD' AND u.run_id=? AND r.accepted=1 AND u.quantity>0
                GROUP BY l.id,l.code,l.ingredient_name,m.unit ORDER BY l.code
                """, (r, i) -> new Lot(r.getLong("id"), r.getString("code"), r.getString("ingredient_name"),
                r.getBigDecimal("used_qty"), r.getString("unit")), entry.stallId, run.id);
        return new Serving(run.id, run.scene, run.meal, run.pot, run.start, run.complete, lots);
    }
}
