package com.campus.foodsurveillance.trace;

import com.campus.foodsurveillance.trace.TraceCommand.Ledger;
import com.campus.foodsurveillance.trace.TraceCommand.Meal;
import com.campus.foodsurveillance.trace.TraceCommand.Scene;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.util.*;

import static com.campus.foodsurveillance.trace.TraceStore.*;

@Service
@RequiredArgsConstructor
@Transactional(readOnly = true)
public class TraceQueries {
    private final TraceStore store;

    public Ledger landing() {
        admin();
        boolean demo = Boolean.TRUE.equals(store.db.queryForObject("""
                SELECT EXISTS(SELECT 1 FROM trace_lot WHERE source='DEMO')
                   AND NOT EXISTS(SELECT 1 FROM trace_supplier WHERE source='FIELD')
                   AND NOT EXISTS(SELECT 1 FROM trace_run WHERE source='FIELD')
                   AND NOT EXISTS(SELECT 1 FROM incident WHERE source='FIELD')
                """, Boolean.class));
        return demo ? Ledger.DEMO : Ledger.FIELD;
    }

    private static final String LOT = """
            l.id lotId,l.code,l.external_code externalCode,l.ingredient_id ingredientId,l.ingredient_name ingredient,
            l.paused manualPaused, effective_pause paused, incident_hold held,m.unit,p.name supplier,p.code supplierCode
            """.replace("effective_pause",PAUSED).replace("incident_hold",HELD);
    private static final String FROM_LOT = """
            FROM trace_lot l JOIN trace_supplier p ON p.id=l.supplier_id
            JOIN trace_material m ON m.source=l.source AND m.ingredient_id=l.ingredient_id
            """;
    private static final String RECEIPT = """
            r.id receiptId,r.stall_id stallId,r.stall_name stallName,r.ticket,r.quantity,r.available,
            r.returned,r.accepted,r.parent_id parentId,DATE_FORMAT(r.received_at,'%Y-%m-%d %H:%i:%s') receivedAt
            """;
    private static final String RUN = """
            s.id runId,s.stall_id stallId,s.stall_name stallName,s.dish_id dishId,s.dish_name dishName,
            s.scene,s.meal,s.pot,s.complete,s.revision,s.inspection_id inspectionId,
            DATE_FORMAT(s.starts_at,'%Y-%m-%d %H:%i:%s') startsAt, DATE_FORMAT(s.ends_at,'%Y-%m-%d %H:%i:%s') endsAt
            """;

    public List<Map<String,Object>> candidates(long inspectionId) {
        admin();
        return store.list("SELECT "+RUN+"""
                FROM trace_run s JOIN hazard_inspection_log h ON h.stall_id=s.stall_id AND h.dish_id=s.dish_id
                    AND DATE(h.create_time)=s.served_on
                WHERE h.id=? AND s.source='FIELD' AND s.inspection_id IS NULL
                  AND NOT EXISTS(SELECT 1 FROM trace_run bound WHERE bound.inspection_id=h.id)
                  AND
                """+ON_SITE_MODEL+" ORDER BY s.starts_at,s.id",inspectionId);
    }

    public Map<String,Object> options(Ledger ledger) {
        Long site = queryScope(ledger, null);
        String src = ledger.name();
        return Map.of(
                "sites",store.list("SELECT id,stall_name name,canteen_name venue,status FROM canteen_stall WHERE (? IS NULL OR id=?) ORDER BY id",site,site),
                "suppliers",store.list("SELECT id,code,name,active FROM trace_supplier WHERE source=? ORDER BY id DESC",src),
                "materials",store.list("""
                        SELECT i.id,i.name,m.unit FROM food_ingredient i
                        LEFT JOIN trace_material m ON m.ingredient_id=i.id AND m.source=? ORDER BY i.name
                        """,src));
    }

    public Map<String,Object> stats(Ledger ledger, Long stallId) {
        Long site = queryScope(ledger, stallId);
        String src = ledger.name();
        var stats = store.one("""
                SELECT COUNT(DISTINCT l.id) lots,COUNT(DISTINCT IF(effective_pause,l.id,NULL)) paused,
                   COUNT(DISTINCT IF(l.external_code IS NULL,l.id,NULL)) unverified, COUNT(r.id) receipts
                FROM trace_lot l JOIN trace_receipt r ON r.lot_id=l.id
                WHERE l.source=? AND (? IS NULL OR r.stall_id=?)
                """.replace("effective_pause",PAUSED),src,site,site);
        stats.put("distribution",store.list("""
                SELECT l.supplier_id supplierId,COUNT(DISTINCT l.id) lots,COUNT(*) receipts,
                       COUNT(DISTINCT r.stall_id) sites,COUNT(DISTINCT IF(l.external_code IS NULL,l.id,NULL)) missing
                FROM trace_lot l JOIN trace_receipt r ON r.lot_id=l.id
                WHERE l.source=? AND (? IS NULL OR r.stall_id=?)
                GROUP BY l.supplier_id ORDER BY lots DESC,l.supplier_id
                """,src,site,site));
        stats.put("scenes",store.list("""
                SELECT s.scene,COUNT(*) runs,SUM(s.complete=0) pending,COUNT(DISTINCT s.stall_id) sites,
                       COUNT(s.inspection_id) linked, COUNT(f.id) reviewed,
                       COALESCE(SUM(f.human_verdict='FALSE_POSITIVE'),0) falsePositive,
                       COALESCE(SUM(f.human_verdict='FALSE_NEGATIVE'),0) falseNegative
                FROM trace_run s LEFT JOIN ai_review_feedback f ON f.inspection_id=s.inspection_id AND s.source='FIELD'
                WHERE s.source=? AND (? IS NULL OR s.stall_id=?)
                GROUP BY s.scene ORDER BY runs DESC,s.scene
                """,src,site,site));
        return stats;
    }

    private Map<String,Object> page(String fields,String from,String order,int page,Object... params) {
        require(page>=1 && page<=1000000,"无效页号");
        var rows = store.list("SELECT COUNT(*) OVER() AS pageTotal,"+fields+from+order
                +" LIMIT 12 OFFSET "+((page-1)*12),params);
        // The expensive receipt aggregation runs once. Beyond the last page there is no row
        // to carry the total, so count explicitly only for that case.
        long count = rows.isEmpty() ? (page==1 ? 0L : store.db.queryForObject(
                "SELECT COUNT(*) "+from,Long.class,params)) : number(rows.get(0),"pageTotal");
        rows.forEach(row -> row.remove("pageTotal"));
        return Map.of("total",count,"rows",rows);
    }

    public Map<String,Object> lots(Ledger ledger, Long stallId, String search, String status, int page) {
        Long site = queryScope(ledger, stallId);
        String filter = switch (status) {
            case "paused" -> " AND "+PAUSED;
            case "missing" -> " AND l.external_code IS NULL";
            case "all" -> "";
            default -> throw new IllegalArgumentException("未知批次状态");
        };
        return page(LOT+",DATE_FORMAT(r.lastReceived,'%Y-%m-%d %H:%i:%s') lastReceived,r.deliveries,r.acceptedDeliveries,r.available,r.sites ",FROM_LOT+"""
                JOIN (SELECT lot_id,MAX(received_at) lastReceived,COUNT(*) deliveries,SUM(accepted=1) acceptedDeliveries,SUM(available) available,
                      GROUP_CONCAT(DISTINCT stall_name ORDER BY stall_name SEPARATOR '、') sites
                      FROM trace_receipt WHERE source=? AND (? IS NULL OR stall_id=?) GROUP BY lot_id) r ON r.lot_id=l.id
                WHERE l.source=? AND (?='' OR LOCATE(?,CONCAT_WS(' ',l.code,l.external_code,l.ingredient_name,p.name,p.code,r.sites))>0
                  OR EXISTS(SELECT 1 FROM trace_event a JOIN trace_lot oldLot ON oldLot.id=a.target_id
                            WHERE a.lot_id=l.id AND a.action='CONFIRM' AND oldLot.code=?))
                """+filter," ORDER BY r.lastReceived DESC,l.id DESC",page,ledger.name(),site,site,ledger.name(),search.strip(),search.strip(),search.strip());
    }

    public Map<String,Object> runs(Ledger ledger, Long stallId, String search, LocalDate day, Scene scene, boolean pending, int page) {
        Long site = queryScope(ledger, stallId);
        String category = scene==null ? null : scene.name();
        return page(RUN,"""
                FROM trace_run s WHERE source=? AND (? IS NULL OR s.stall_id=?) AND (? IS NULL OR s.served_on=?)
                AND (? IS NULL OR s.scene=?) AND (?=0 OR s.complete=0)
                AND (?='' OR LOCATE(?,CONCAT_WS(' ',s.dish_name,s.stall_name,s.meal,s.pot))>0)
                """," ORDER BY s.starts_at DESC,s.id DESC",page,ledger.name(),site,site,day,day,category,category,pending,search.strip(),search.strip());
    }

    public Map<String,Object> kitchen(Ledger ledger, long stallId) {
        scope(stallId);
        var recipes = store.list("""
                SELECT d.id dishId,d.dish_name dishName,i.id,i.name FROM food_dish d
                LEFT JOIN dish_ingredient_relation r ON r.dish_id=d.id LEFT JOIN food_ingredient i ON i.id=r.ingredient_id
                WHERE d.stall_id=? AND d.status=1 ORDER BY d.id,i.id
                """,stallId);
        var stock = store.list("SELECT "+LOT+","+RECEIPT+FROM_LOT+"""
                JOIN trace_receipt r ON r.lot_id=l.id WHERE l.source=? AND r.stall_id=?
                AND r.accepted=1 AND r.available>0 AND NOT effective_pause AND l.external_code IS NOT NULL
                ORDER BY r.received_at DESC,r.id DESC
                """.replace("effective_pause",PAUSED),ledger.name(),stallId);
        return Map.of("recipes",recipes,"stock",stock);
    }

    private List<Map<String,Object>> history(String src, Long run, Long lot, Long site) {
        return store.list("""
                SELECT action,operator_id operatorId,result_id resultId,target_id targetId,reason,DATE_FORMAT(created_at,'%Y-%m-%d %H:%i:%s') createdAt,
                     IF(action IN ('REVISE','SERVE'),CAST(JSON_EXTRACT(payload,'$.items') AS CHAR),NULL) items,
                     JSON_UNQUOTE(JSON_EXTRACT(payload,'$.occurredAt')) occurredAt,
                     JSON_UNQUOTE(JSON_EXTRACT(payload,'$.quantity')) quantity,JSON_UNQUOTE(JSON_EXTRACT(payload,'$.ticket')) ticket
                FROM trace_event WHERE source=? AND (run_id=? OR lot_id=? OR lot_id IN (
                    SELECT a.target_id FROM trace_event a WHERE a.lot_id=? AND a.action='CONFIRM' AND a.target_id<>a.lot_id))
                AND (? IS NULL OR stall_id=? OR (stall_id IS NULL AND action IN ('PAUSE','RESUME','CONFIRM')))
                ORDER BY id DESC
                """,src,run,lot,lot,site,site);
    }

    public Map<String,Object> run(Ledger ledger, long id) {
        Long site = queryScope(ledger, null);
        String src = ledger.name();
        var run = store.one("SELECT "+RUN+"""
                ,CAST(s.recipe AS CHAR) recipe FROM trace_run s
                WHERE s.source=? AND s.id=? AND (? IS NULL OR s.stall_id=?)
                """,src,id,site,site);
        run.put("items",store.list("SELECT "+LOT+","+RECEIPT+",u.quantity used "+FROM_LOT+"""
                JOIN trace_receipt r ON r.lot_id=l.id JOIN trace_usage u ON u.receipt_id=r.id
                WHERE u.run_id=? ORDER BY r.id
                """,id));
        run.put("history",history(src,id,null,site));
        return run;
    }

    public Map<String,Object> lot(Ledger ledger, long id) {
        Long site = queryScope(ledger, null);
        String src = ledger.name();
        var lot = store.one("SELECT "+LOT+FROM_LOT+"""
                WHERE l.source=? AND l.id=? AND EXISTS(SELECT 1 FROM trace_receipt r
                WHERE r.lot_id=l.id AND (? IS NULL OR r.stall_id=?))
                """,src,id,site,site);
        lot.put("receipts",store.list("SELECT "+RECEIPT+"""
                FROM trace_receipt r WHERE r.lot_id=? AND (? IS NULL OR r.stall_id=?) ORDER BY r.id DESC
                """,id,site,site));
        // 命中只看真实投料。按锅汇总同一批的多张验收单，不漏掉配方外的临时加料。
        var hits = store.list("SELECT "+RUN+"""
                ,u.used FROM trace_run s JOIN (
                  SELECT u.run_id,SUM(u.quantity) used FROM trace_usage u JOIN trace_receipt r ON r.id=u.receipt_id
                  WHERE r.lot_id=? GROUP BY u.run_id
                ) u ON u.run_id=s.id WHERE s.source=? AND (? IS NULL OR s.stall_id=?)
                ORDER BY s.starts_at DESC
                """,id,src,site,site);
        lot.put("hits",hits);
        // 待核实范围是同门店到货后，历史配方含此原料且投料未齐的锅次。无供餐记录不能推断为未使用。
        var candidates = store.list("SELECT "+RUN+"""
                FROM trace_run s JOIN (
                  SELECT stall_id,MIN(received_at) firstArrival FROM trace_receipt WHERE lot_id=? AND accepted=1 GROUP BY stall_id
                ) r ON s.stall_id=r.stall_id AND s.starts_at>=r.firstArrival
                WHERE s.source=? AND (? IS NULL OR s.stall_id=?) AND s.complete=0
                AND JSON_CONTAINS(s.recipe,JSON_OBJECT('id',CAST(? AS UNSIGNED)))
                AND NOT EXISTS (SELECT 1 FROM trace_usage u JOIN trace_receipt t ON t.id=u.receipt_id
                                WHERE u.run_id=s.id AND t.lot_id=?)
                ORDER BY s.starts_at DESC
                """,id,src,site,site,lot.get("ingredientId"),id);
        lot.put("pending",candidates);
        // Same visibility as the incident board, including after a scope refresh.
        lot.put("incidents", store.list("""
                SELECT i.id,i.title,i.state,a.held FROM incident_lot a
                JOIN incident i ON i.id=a.incident_id AND i.source=a.source
                WHERE a.lot_id=? AND a.source=? AND (? IS NULL OR EXISTS(
                    SELECT 1 FROM recall_task t WHERE t.incident_id=i.id
                    AND t.revision=i.scope_version AND t.stall_id=?))
                ORDER BY a.held DESC,i.updated_at DESC,i.id DESC
                """,id,src,site,site));
        lot.put("history",history(src,null,id,site));
        return lot;
    }

    /** 消费者只能查正式供餐摘要，不能读内部凭证、员工、用量、联系方式或演示数据。 */
    public List<Map<String,Object>> publicSummary(long dishId, LocalDate day, Meal meal) {
        require(day!=null && meal!=null,"请选择日期与餐次");
        // 150 items of up to 100 utf8mb4 characters plus separators can exceed MySQL's
        // default 1 KiB GROUP_CONCAT limit. Limit the override to this one statement.
        var rows = store.list("""
                SELECT /*+ SET_VAR(group_concat_max_len=65535) */ s.id runId,s.stall_name stallName,s.dish_name dishName,s.scene,s.meal,s.pot,
                    DATE_FORMAT(s.starts_at,'%Y-%m-%d %H:%i') startsAt, DATE_FORMAT(s.ends_at,'%Y-%m-%d %H:%i') endsAt,
                    s.complete, GROUP_CONCAT(DISTINCT l.ingredient_name ORDER BY l.ingredient_name SEPARATOR '、') ingredients,
                    MAX(COALESCE(effective_pause,0)) paused,COUNT(DISTINCT l.id) lots
                FROM trace_run s LEFT JOIN trace_usage u ON u.run_id=s.id
                LEFT JOIN trace_receipt r ON r.id=u.receipt_id LEFT JOIN trace_lot l ON l.id=r.lot_id
                WHERE s.source='FIELD' AND s.dish_id=? AND s.served_on=? AND s.meal=? AND s.starts_at<=NOW()
                GROUP BY s.id ORDER BY s.starts_at,s.id
                """.replace("effective_pause",PAUSED),dishId,day,meal.name());
        if (rows.isEmpty()) return rows;
        var notices = store.list("""
                SELECT s.id runId,n.content,n.contact,DATE_FORMAT(n.published_at,'%Y-%m-%d %H:%i') publishedAt
                FROM trace_run s JOIN incident_scope_item si ON si.run_id=s.id AND si.source=s.source
                JOIN incident_notice n ON n.incident_id=si.incident_id AND n.revision=si.revision
                WHERE s.source='FIELD' AND s.dish_id=? AND s.served_on=? AND s.meal=? AND s.starts_at<=NOW()
                  AND si.confirmed=1 AND n.state='PUBLISHED' ORDER BY n.id DESC
                """,dishId,day,meal.name());
        Map<Object,List<Map<String,Object>>> grouped=new HashMap<>();
        for(var notice:notices) grouped.computeIfAbsent(notice.remove("runId"),k->new ArrayList<>()).add(notice);
        for(var row:rows) row.put("notices",grouped.getOrDefault(row.remove("runId"),List.of()));
        return rows;
    }
}
