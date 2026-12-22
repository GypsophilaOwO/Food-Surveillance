package com.campus.foodsurveillance.trace;

import tools.jackson.core.JacksonException;
import com.fasterxml.jackson.annotation.JsonInclude;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.*;

import static com.campus.foodsurveillance.trace.TraceStore.require;

/** One ledger, a set of internal lot IDs and a stable order for all evidence. */
@Component
@RequiredArgsConstructor
public class IncidentScope {
    private final TraceStore store;

    public record Delivery(long receiptId, long lotId, String code, String externalCode, String ingredient,
                           String supplier, String unit, long stallId, String stallName, String ticket,
                           String receivedAt, Long parentId, BigDecimal quantity, BigDecimal available,
                           BigDecimal returned) {}
    public record ReturnRef(long eventId, long receiptId, String ticket, BigDecimal quantity, String occurredAt) {}
    public record Match(long lotId, Long receiptId, BigDecimal used) {}
    public record MealRun(long runId, long stallId, String stallName, long dishId, String dishName, String scene,
                          String meal, String pot, String startsAt, String endsAt, String recipe, int revision,
                          Long inspectionId, boolean complete, List<Match> matches) {
        public boolean confirmed() { return matches.stream().anyMatch(m -> m.receiptId()!=null); }
        public boolean needsCheck() { return matches.stream().anyMatch(m -> m.receiptId()==null); }
    }

    public record InspectionLink(long inspectionId, long runId, long reviewId, String level) {}

    public record Snapshot(List<Delivery> receipts, List<MealRun> runs, List<ReturnRef> returns,
                           @JsonInclude(JsonInclude.Include.NON_NULL) InspectionLink inspection) {
        Snapshot(List<Delivery> receipts, List<MealRun> runs, List<ReturnRef> returns) {
            this(receipts, runs, returns, null);
        }

        Snapshot scopeOnly() {
            return inspection==null ? this : new Snapshot(receipts, runs, returns);
        }

        Snapshot forSite(Long site) {
            if (site==null) return this;
            var local=receipts.stream().filter(r -> r.stallId()==site).toList();
            Set<Long> ids=new HashSet<>();
            local.forEach(r -> ids.add(r.receiptId()));
            return new Snapshot(local,runs.stream().filter(r -> r.stallId()==site).toList(),
                    returns.stream().filter(r -> ids.contains(r.receiptId())).toList());
        }
        Map<Long,String> sites() {
            Map<Long,String> sites=new TreeMap<>();
            receipts.forEach(r -> sites.put(r.stallId(),r.stallName()));
            return sites;
        }
        List<Long> lots() { return receipts.stream().map(Delivery::lotId).distinct().sorted().toList(); }
        // 收货量只计根单。调拨子单有自己的结余，未向平台提供实际销量。
        Map<String,Object> view() {
            Map<String,Map<String,BigDecimal>> totals=new TreeMap<>();
            Map<Long,String> units=new HashMap<>();
            for (var r:receipts) {
                var sum=totals.computeIfAbsent(r.unit(),k -> new TreeMap<>(Map.of("incoming",BigDecimal.ZERO,
                        "used",BigDecimal.ZERO,"available",BigDecimal.ZERO,"returned",BigDecimal.ZERO)));
                units.put(r.lotId(),r.unit());
                if (r.parentId()==null) sum.merge("incoming",r.quantity(),BigDecimal::add);
                sum.merge("available",r.available(),BigDecimal::add);
                sum.merge("returned",r.returned(),BigDecimal::add);
            }
            for (var run:runs) for (var m:run.matches()) if (m.used()!=null) {
                totals.get(units.get(m.lotId())).merge("used",m.used(),BigDecimal::add);
            }
            return Map.of("receipts",receipts,"runs",runs,"returns",returns,"totals",totals,
                    "confirmed",runs.stream().filter(MealRun::confirmed).count(),
                    "pending",runs.stream().filter(MealRun::needsCheck).count(),"siteCount",sites().size());
        }
    }

    String digest(Object body) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(store.encode(body).getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException ex) { throw new IllegalStateException(ex); }
    }

    Snapshot read(String json) {
        try { return store.mapper.readValue(json, Snapshot.class); }
        catch (JacksonException e) { throw new IllegalStateException("无法读取事件快照",e); }
    }

    Snapshot build(String source,List<Long> lotIds) {
        require(lotIds!=null && !lotIds.isEmpty() && lotIds.size()<=30 &&
                lotIds.stream().allMatch(id->id!=null && id>0) && new HashSet<>(lotIds).size()==lotIds.size(),
                "请选择同一账本下 1 至 30 个不同批次");
        var db=new NamedParameterJdbcTemplate(store.db);
        var args=Map.of("src",source,"ids",lotIds);
        var receipts=db.query("""
                SELECT r.id,l.id,l.code,l.external_code,l.ingredient_name,p.name,m.unit,
                       r.stall_id,r.stall_name,r.ticket,DATE_FORMAT(r.received_at,'%Y-%m-%d %H:%i:%s'),
                       r.parent_id,r.quantity,r.available,r.returned
                FROM trace_lot l JOIN trace_supplier p ON p.id=l.supplier_id
                JOIN trace_material m ON m.source=l.source AND m.ingredient_id=l.ingredient_id
                JOIN trace_receipt r ON r.lot_id=l.id
                WHERE l.source=:src AND l.id IN (:ids) AND r.accepted=1 AND l.external_code IS NOT NULL
                ORDER BY r.id
                """,args,(r,n)->new Delivery(r.getLong(1),r.getLong(2),r.getString(3),r.getString(4),
                r.getString(5),r.getString(6),r.getString(7),r.getLong(8),r.getString(9),r.getString(10),
                r.getString(11),r.getObject(12,Long.class),r.getBigDecimal(13),r.getBigDecimal(14),r.getBigDecimal(15)));
        require(receipts.stream().map(Delivery::lotId).distinct().count()==lotIds.size(),
                "批次须属于当前账本、已补齐批号且至少有一张通过验收的单据");
        var returns=db.query("""
                SELECT e.id,r.id,JSON_UNQUOTE(JSON_EXTRACT(e.payload,'$.ticket')),
                       JSON_UNQUOTE(JSON_EXTRACT(e.payload,'$.quantity')),JSON_UNQUOTE(JSON_EXTRACT(e.payload,'$.occurredAt'))
                FROM trace_receipt r JOIN trace_event e ON e.target_id=r.id AND e.source=r.source
                WHERE r.source=:src AND r.lot_id IN (:ids) AND e.action='RETURN' AND e.result_id IS NOT NULL
                ORDER BY e.id
                """,args,(r,n)->new ReturnRef(r.getLong(1),r.getLong(2),r.getString(3),r.getBigDecimal(4),r.getString(5)));
        // 同一锅只有一个条目。配方中的候选批次不计实际用量，与实际命中同时保留。
        var runs=new LinkedHashMap<Long,MealRun>();
        db.query("""
                WITH arrivals AS (
                    SELECT r.lot_id,r.stall_id,l.ingredient_id,MIN(r.received_at) first_at
                    FROM trace_receipt r JOIN trace_lot l ON l.id=r.lot_id
                    WHERE r.source=:src AND r.lot_id IN (:ids) AND r.accepted=1
                    GROUP BY r.lot_id,r.stall_id,l.ingredient_id
                ), hits AS (
                    SELECT u.run_id,r.lot_id,r.id receipt_id,u.quantity
                    FROM trace_usage u JOIN trace_receipt r ON r.id=u.receipt_id AND r.source=u.source
                    JOIN trace_run s ON s.id=u.run_id AND s.source=u.source AND s.stall_id=r.stall_id
                    WHERE r.source=:src AND r.lot_id IN (:ids) AND r.accepted=1 AND u.quantity>0
                ), evidence AS (
                    SELECT * FROM hits
                    UNION ALL
                    SELECT s.id,a.lot_id,NULL,NULL FROM arrivals a JOIN trace_run s
                        ON s.stall_id=a.stall_id AND s.starts_at>=a.first_at
                    WHERE s.source=:src AND s.complete=0
                    AND JSON_CONTAINS(s.recipe,JSON_OBJECT('id',CAST(a.ingredient_id AS UNSIGNED)))
                    AND NOT EXISTS(SELECT 1 FROM hits h WHERE h.run_id=s.id AND h.lot_id=a.lot_id)
                )
                SELECT s.id,s.stall_id,s.stall_name,s.dish_id,s.dish_name,s.scene,s.meal,s.pot,
                       DATE_FORMAT(s.starts_at,'%Y-%m-%d %H:%i:%s'),DATE_FORMAT(s.ends_at,'%Y-%m-%d %H:%i:%s'),
                       CAST(s.recipe AS CHAR),s.revision,s.inspection_id,s.complete,e.lot_id,e.receipt_id,e.quantity
                FROM evidence e JOIN trace_run s ON s.id=e.run_id
                WHERE s.source=:src ORDER BY s.id,e.lot_id,e.receipt_id
                """,args,r -> {
            long id=r.getLong(1);
            if(!runs.containsKey(id)) runs.put(id,new MealRun(id,r.getLong(2),r.getString(3),r.getLong(4),
                    r.getString(5),r.getString(6),r.getString(7),r.getString(8),r.getString(9),r.getString(10),
                    r.getString(11),r.getInt(12),r.getObject(13,Long.class),r.getBoolean(14),new ArrayList<>()));
            runs.get(id).matches().add(new Match(r.getLong(15),r.getObject(16,Long.class),r.getBigDecimal(17)));
        });
        return new Snapshot(receipts,List.copyOf(runs.values()),returns);
    }

    // Link only selected, documented inputs to an adjudicated inspection. Recipe candidates are never evidence.
    Snapshot withInspection(String source, Snapshot scope, Long inspectionId, boolean lock) {
        if (inspectionId==null) return scope;
        require("FIELD".equals(source),"模拟账本不能引用现场巡检");
        if (lock) {
            // Review writers lock this row before appending history. The ledger gate protects the run and usage.
            store.one("SELECT id FROM hazard_inspection_log WHERE id=? FOR SHARE", inspectionId);
        }
        var links=store.db.query("""
                SELECT h.id,s.id,r.id,r.corrected_level
                FROM hazard_inspection_log h
                JOIN trace_run s ON s.inspection_id=h.id AND s.source='FIELD' AND s.stall_id=h.stall_id
                     AND s.dish_id=h.dish_id AND s.served_on=DATE(h.create_time)
                JOIN inspection_review_history r ON r.id=(SELECT MAX(t.id) FROM inspection_review_history t
                     WHERE t.inspection_id=h.id)
                WHERE h.id=? AND r.sync_work_order=1 AND r.corrected_level=h.ml_predicted_level
                    AND h.inspection_status IN ('PENDING','SUBMITTED','REJECTED')
                    AND r.corrected_level IN ('LOW_RISK','MEDIUM_RISK','HIGH_HAZARD') AND
                """+TraceStore.ON_SITE_MODEL, (rs,n)->new InspectionLink(rs.getLong(1),rs.getLong(2),
                        rs.getLong(3),rs.getString(4)),inspectionId);
        require(links.size()==1,"请核对现场供餐关联、最新同步的人工复核和未销号的风险工单");
        var link=links.get(0);
        var used=new HashSet<Long>();
        for (var run:scope.runs()) {
            if (run.runId()!=link.runId() || !inspectionId.equals(run.inspectionId())) continue;
            for (var match:run.matches()) {
                if (match.receiptId()!=null && match.used()!=null && match.used().signum()>0) used.add(match.lotId());
            }
        }
        require(used.containsAll(scope.lots()),"所选批次必须有该巡检关联锅次的实际投料凭据，请重新核对");
        return new Snapshot(scope.receipts(),scope.runs(),scope.returns(),link);
    }

    InspectionLink opening(long incident) {
        String json=store.db.queryForObject("""
                SELECT CAST(JSON_EXTRACT(snapshot,'$.inspection') AS CHAR) FROM incident_scope
                WHERE incident_id=? AND revision=1
                """,String.class,incident);
        if (json==null) return null;
        try { return store.mapper.readValue(json,InspectionLink.class); }
        catch (JacksonException e) { throw new IllegalStateException("无法读取立案巡检依据",e); }
    }

    void save(long incident,String src,int revision,Snapshot snapshot,long user) {
        // Keep the inventory digest compatible with older snapshots and independent of later work order decisions.
        store.db.update("INSERT INTO incident_scope(incident_id,revision,digest,snapshot,created_by) VALUES(?,?,?,?,?)",
                incident,revision,digest(snapshot.scopeOnly()),store.encode(snapshot),user);
        var runs = snapshot.runs();
        final int batchSize = 200;
        for (int start = 0; start < runs.size(); start += batchSize) {
            var batch = runs.subList(start, Math.min(start + batchSize, runs.size()));
            store.db.batchUpdate("""
                    INSERT INTO incident_scope_item(incident_id,revision,source,run_id,confirmed) VALUES(?,?,?,?,?)
                    """, batch.stream().map(r -> new Object[]{incident, revision, src, r.runId(), r.confirmed()}).toList());
        }
    }
}
