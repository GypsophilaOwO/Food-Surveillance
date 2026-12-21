package com.campus.foodsurveillance.trace;

import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.exception.AccessDeniedException;
import com.campus.foodsurveillance.exception.ResourceNotFoundException;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.Map;

@Component
@RequiredArgsConstructor
class TraceStore {
    final JdbcTemplate db;
    final ObjectMapper mapper;

    // All stock paths join trace_lot as l. Manual and per-incident holds have separate lifetimes.
    static final String HELD = "EXISTS(SELECT 1 FROM incident_lot ih WHERE ih.source=l.source AND ih.lot_id=l.id AND ih.held=1)";
    static final String PAUSED = "(l.paused=1 OR "+HELD+")";

    // Same eligibility for suggesting a run, confirming the link and opening an investigation.
    static final String ON_SITE_MODEL = """
            h.inspection_source='ON_SITE' AND h.ml_confidence BETWEEN 0 AND 1
            AND CASE WHEN JSON_VALID(h.inspection_evidence) THEN
                JSON_TYPE(JSON_EXTRACT(h.inspection_evidence,'$.model'))='STRING'
                AND LOWER(TRIM(JSON_UNQUOTE(JSON_EXTRACT(h.inspection_evidence,'$.model')))) NOT IN ('','unknown','null')
                AND LOWER(JSON_UNQUOTE(JSON_EXTRACT(h.inspection_evidence,'$.model'))) NOT LIKE '%fallback%'
            ELSE FALSE END
            """;

    void guard(String source, boolean exclusive) {
        one("SELECT source FROM incident_gate WHERE source=? " + (exclusive ? "FOR UPDATE" : "FOR SHARE"),source);
    }

    static void require(boolean ok, String message) {
        if (!ok) throw new IllegalArgumentException(message);
    }

    static void admin() {
        if (!UserContext.isAdmin()) throw new AccessDeniedException("仅监管管理员可执行此操作");
    }

    static Long queryScope(TraceCommand.Ledger source, Long requested) {
        if (UserContext.isDemoReader() && source == TraceCommand.Ledger.DEMO) return requested;
        return scope(requested);
    }

    static Long scope(Long requested) {
        if (UserContext.isAdmin()) return requested;
        Long site = UserContext.getCurrentStallId();
        if (site == null || !UserContext.canManageStall(site) || (requested != null && !site.equals(requested))) {
            throw new AccessDeniedException("仅允许访问绑定的门店或档口");
        }
        return site;
    }

    String encode(Object value) {
        try {
            return mapper.writeValueAsString(value);
        } catch (JsonProcessingException e) {
            throw new IllegalArgumentException("无法保存追溯凭据", e);
        }
    }

    long insert(String sql, Object... args) {
        // 所有写入由同一 Spring 事务持有连接。
        db.update(sql, args);
        return db.queryForObject("SELECT LAST_INSERT_ID()", Long.class);
    }

    List<Map<String, Object>> list(String sql, Object... args) {
        return db.queryForList(sql, args);
    }

    Map<String, Object> one(String sql, Object... args) {
        var rows = list(sql, args);
        if (rows.isEmpty()) throw new ResourceNotFoundException("当前账本中未找到对应记录");
        return rows.get(0);
    }

    static long number(Map<String, Object> row, String key) {
        return ((Number)row.get(key)).longValue();
    }
}
