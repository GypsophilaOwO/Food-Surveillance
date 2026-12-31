package com.campus.foodsurveillance.controller;

import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.core.RedisCallback;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** Startup probe for the core workflow. AI availability is reported separately. */
@RestController
@RequiredArgsConstructor
public class ReadinessController {
    private final JdbcTemplate database;
    private final StringRedisTemplate redis;
    @Value("${food.public-site:false}")
    private boolean publicSite;

    @GetMapping("/ready")
    public ResponseEntity<String> ready() {
        try {
            // Validate the migrated schema even on an empty ledger. No business rows are read.
            database.queryForList("""
                    SELECT u.id, u.stall_id, d.id, s.id, g.id, rel.ingredient_id,
                           jp.title, hp.current_medications, hm.owner_user_id, hm.current_medications,
                           ch.rule_name, ad.cn_name, dc.conflict_code, hg.hazard_code,
                           w.matched_drug_conflicts, eb.target_stall_id, cfg.review_confidence_floor, cfg.force_rule_fallback,
                           i.inspection_source, i.inspection_evidence, r.request_key, a.risk_debit,
                           h.resulting_status, cr.request_key, cr.payload_hash, cr.response_snapshot,
                           f.human_verdict, p.active, m.unit, l.paused, t.available,
                           b.inspection_id, b.revision, x.quantity, e.result_id,
                           v.version, il.held, sc.digest, si.confirmed, rt.due_at, rr.media_type,
                           ie.fingerprint, ino.published_at, ig.source
                    FROM sys_user u, food_dish d, canteen_stall s, food_ingredient g,
                         job_position jp, user_health_profile hp, user_health_member hm,
                         cross_hazard_rule ch, food_additive_standard ad, drug_food_conflict dc,
                         food_hazard_control_guide hg, personal_warning_log w, early_warning_bulletin eb,
                         sys_ai_policy_config cfg, dish_ingredient_relation rel, hazard_inspection_log i,
                         inspection_request_receipt r, inspection_accounting a,
                         inspection_review_history h, inspection_review_receipt cr, ai_review_feedback f,
                         trace_supplier p, trace_material m, trace_lot l, trace_receipt t,
                         trace_run b, trace_usage x, trace_event e, incident v, incident_lot il,
                         incident_scope sc, incident_scope_item si, recall_task rt, recall_receipt rr,
                         incident_event ie, incident_notice ino, incident_gate ig LIMIT 0
                    """);
            if (publicSite) database.queryForList("""
                    SELECT a.user_id, a.suspended, a.access_version, a.last_login_at, a.last_active_at,
                           rc.user_id, rc.purpose, rc.code_hash, rc.access_version, rc.created_at, rc.expires_at,
                           b.user_handle, b.generation, b.valid_until, b.permit_hash, b.replace_all, d.credential_id,
                           d.sign_count, d.public_key, d.last_used_at, e.id, e.occurred_at, e.action, e.subject_id, e.operator_id, e.previous_stall_id, e.stall_id
                      FROM site_account_state a, site_auth_event e, site_owner_factor owner,
                           site_admin_change journal, site_archived_job archived, site_owner_binding b,
                           site_owner_device d, site_password_recovery rc LIMIT 0
                    """);
            if (!Integer.valueOf(2).equals(database.queryForObject(
                    "SELECT COUNT(*) FROM incident_gate WHERE source IN ('FIELD','DEMO')",Integer.class))) {
                return ResponseEntity.status(503).body("NOT_READY");
            }
            if ("PONG".equals(redis.execute((RedisCallback<String>) connection -> connection.ping()))) {
                return ResponseEntity.ok("UP");
            }
        } catch (DataAccessException ignored) {
            // Public probe responses must not contain connection or query details.
        }
        return ResponseEntity.status(503).body("NOT_READY");
    }
}
