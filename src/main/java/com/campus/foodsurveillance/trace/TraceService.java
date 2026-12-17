package com.campus.foodsurveillance.trace;

import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.trace.TraceCommand.*;
import lombok.RequiredArgsConstructor;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.annotation.Isolation;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.LocalDateTime;
import java.util.*;

import static com.campus.foodsurveillance.trace.TraceStore.*;

/** 收货、调拨、退货、投料及更正均与操作回执原子提交，独立于巡检计分与通告流程。 */
@Service
@RequiredArgsConstructor
@Transactional(isolation = Isolation.READ_COMMITTED)
public class TraceService {
    private final TraceStore store;

    private record Change(long result, Long site, Long lot, Long run, String reason) {}
    private interface Mutation { Change apply(); }

    private long record(Ledger ledger, String key, String action, Long target, Object data, Mutation mutation) {
        Long actor = UserContext.getCurrentUserId();
        require(actor != null && key != null && key.matches("[a-zA-Z0-9_.:-]{1,80}"), "请提供有效的 Idempotency-Key");
        scope(null);
        String src = ledger.name();
        store.guard(src,false);
        String body = store.encode(data);
        String fingerprint;
        try {
            fingerprint = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest((action + ":" + target + ":" + body).getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
        store.db.update("""
                INSERT INTO trace_event(source,operator_id,request_id,action,target_id,fingerprint,payload)
                VALUES(?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE id=id
                """, src, actor, key, action, target, fingerprint, body);
        var event = store.one("""
                SELECT id,stall_id,result_id,fingerprint FROM trace_event
                WHERE source=? AND operator_id=? AND request_id=? FOR UPDATE
                """, src,actor,key);
        require(fingerprint.equals(event.get("fingerprint")), "请求编号已绑定其他内容，请核对原单");
        if (event.get("result_id") != null) {
            scope((Long)event.get("stall_id"));
            return number(event,"result_id");
        }
        try {
            Change change = mutation.apply();
            store.db.update("UPDATE trace_event SET result_id=?,stall_id=?,lot_id=?,run_id=?,reason=? WHERE id=?",
                    change.result,change.site,change.lot,change.run,change.reason,event.get("id"));
            return change.result;
        } catch (DuplicateKeyException e) {
            throw new IllegalArgumentException("编号或记录重复，请核对原单后再操作");
        }
    }

    public long supplier(Ledger source, String key, Supplier dto) {
        admin();
        return record(source,key,"SUPPLIER",null,dto,() -> new Change(store.insert(
                "INSERT INTO trace_supplier(source,code,name) VALUES(?,?,?)",
                source.name(),dto.code().strip(),dto.name().strip()),null,null,null,null));
    }

    public long supplierState(Ledger source, String key, long id, Switch dto) {
        admin();
        return record(source,key,"SUPPLIER_STATE",id,dto,() -> {
            require(store.db.update("UPDATE trace_supplier SET active=? WHERE source=? AND id=? AND active<>?",
                    dto.enabled(),source.name(),id,dto.enabled())==1,"供应商不存在或状态未变化");
            return new Change(id,null,null,null,dto.reason());
        });
    }

    public long lotState(Ledger source, String key, long id, Switch dto) {
        admin();
        return record(source,key,dto.enabled() ? "RESUME" : "PAUSE",id,dto,() -> {
            require(store.db.update("UPDATE trace_lot SET paused=? WHERE source=? AND id=? AND paused=?",
                    !dto.enabled(),source.name(),id,dto.enabled())==1,"批次不存在或状态未变化");
            return new Change(id,null,id,null,dto.reason());
        });
    }

    public long confirm(Ledger source, String key, long id, Confirm dto) {
        admin();
        return record(source,key,"CONFIRM",id,dto,() -> {
            String src = source.name();
            String code = dto.externalCode().strip();
            var pending = store.one("""
                    SELECT ingredient_id,supplier_id,external_code,paused FROM trace_lot
                    WHERE source=? AND id=? FOR UPDATE
                    """,src,id);
            require(pending.get("external_code")==null,"只允许补录未核实的外包装批号");
            var existing = store.list("""
                    SELECT id FROM trace_lot WHERE source=? AND ingredient_id=? AND supplier_id=?
                    AND external_code=? FOR UPDATE
                    """,src,pending.get("ingredient_id"),pending.get("supplier_id"),code);
            if (!existing.isEmpty()) {
                // 迟到的票据可能归属于已经验收的另一车次。原批次编号保留为别名，不改写原始事件。
                long known = number(existing.get(0),"id");
                require(number(pending,"paused")==0,"暂停中的待核实批次需要先复核解除暂停");
                require(store.db.update("UPDATE trace_receipt SET lot_id=? WHERE source=? AND lot_id=?",
                        known,src,id)>0,"该验收单已归入其他批次，请重新查询");
                return new Change(known,null,known,null,dto.reason());
            }
            require(store.db.update("""
                    UPDATE trace_lot l SET external_code=? WHERE source=? AND id=?
                    AND EXISTS(SELECT 1 FROM trace_receipt WHERE lot_id=l.id)
                    """,code,src,id)==1,"该验收单已归入其他批次，请重新查询");
            return new Change(id,null,id,null,dto.reason());
        });
    }

    private String siteName(long id) {
        return (String)store.one("SELECT stall_name FROM canteen_stall WHERE id=? AND status=1 FOR SHARE",id)
                .get("stall_name");
    }

    private static void amount(String unit, BigDecimal n) {
        require(n.signum()>0 && n.scale()<=3,"数量必须为正，最多三位小数");
        if (Set.of("枚","件","袋").contains(unit)) require(n.stripTrailingZeros().scale()<=0,"该单位必须按整数登记");
    }

    public long receive(Ledger ledger, String key, Receipt dto) {
        scope(dto.stallId());
        String src = ledger.name();
        return record(ledger,key,"RECEIVE",null,dto,() -> {
            String site = siteName(dto.stallId());
            require(!dto.receivedAt().isAfter(LocalDateTime.now()),"到货时间不能晚于当前时间");
            String unit = dto.unit().name();
            amount(unit,dto.quantity());
            store.one("SELECT id FROM trace_supplier WHERE id=? AND source=? AND active=1 FOR SHARE",dto.supplierId(),src);
            var ingredient = store.one("SELECT name FROM food_ingredient WHERE id=? FOR SHARE",dto.ingredientId());
            store.db.update("""
                    INSERT INTO trace_material(source,ingredient_id,unit) VALUES(?,?,?)
                    ON DUPLICATE KEY UPDATE unit=unit
                    """,src,dto.ingredientId(),unit);
            var material = store.one("SELECT unit FROM trace_material WHERE source=? AND ingredient_id=? FOR UPDATE",
                    src,dto.ingredientId());
            require(unit.equals(material.get("unit")),"同一原料必须统一使用" + material.get("unit"));
            String external = dto.externalCode()==null || dto.externalCode().isBlank() ? null : dto.externalCode().strip();
            if (external==null) {
                require(store.list("""
                        SELECT r.id FROM trace_receipt r JOIN trace_lot l ON l.id=r.lot_id
                        WHERE r.source=? AND r.stall_id=? AND r.ticket=? AND l.supplier_id=?
                        AND l.ingredient_id=? AND l.external_code IS NULL
                        """,src,dto.stallId(),dto.ticket().strip(),dto.supplierId(),dto.ingredientId()).isEmpty(),
                        "已有同单号的待核实原料，请先核实原单或填写分行编号");
            }
            long lot = store.insert("""
                    INSERT INTO trace_lot(source,code,ingredient_id,ingredient_name,supplier_id,external_code)
                    VALUES(?,?,?,?,?,?) ON DUPLICATE KEY UPDATE id=LAST_INSERT_ID(id)
                    """,src,"LOT-"+UUID.randomUUID().toString().replace("-",""),dto.ingredientId(),
                    ingredient.get("name"),dto.supplierId(),external);
            long receipt = receipt(src,lot,dto.stallId(),site,null,dto.receivedAt(),dto.accepted(),dto.quantity(),dto.ticket());
            return new Change(receipt,dto.stallId(),lot,null,null);
        });
    }

    private long receipt(String src, long lot, long site, String name, Long parent, LocalDateTime time,
                         boolean accepted, BigDecimal qty, String ticket) {
        return store.insert("""
                INSERT INTO trace_receipt(source,lot_id,stall_id,stall_name,parent_id,received_at,accepted,
                  quantity,available,ticket,operator_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)
                """,src,lot,site,name,parent,time,accepted,qty,accepted ? qty : BigDecimal.ZERO,ticket.strip(),
                UserContext.getCurrentUserId());
    }

    /** 每行使用采购系统提供的稳定行号。校验或写入任一行失败时，连同本次的新回执一起回滚。 */
    public long importReceipts(Ledger ledger, String key, ImportBatch batch) {
        require(ledger==batch.ledger(),"文件所属账本与当前账本不一致");
        batch.lines().forEach(line -> scope(line.receipt().stallId()));
        return record(ledger,key,"IMPORT",null,batch,() -> {
            var seen = new HashSet<String>();
            int row = 1;
            for (ImportLine line : batch.lines()) {
                row++;
                require(seen.add(line.lineKey()),"第 "+row+" 行的外部行号重复");
                try {
                    receive(ledger,"import:"+line.lineKey(),line.receipt());
                } catch (IllegalArgumentException | com.campus.foodsurveillance.exception.ResourceNotFoundException e) {
                    throw new IllegalArgumentException("第 "+row+" 行，"+e.getMessage()+"。本次导入已回滚");
                }
            }
            return new Change(batch.lines().size(),scope(null),null,null,null);
        });
    }

    private record Stock(long site, long lot, long ingredient, String unit, LocalDateTime arrival, boolean usable,
                         boolean hasReturns) {}

    private Stock stock(String src, long id) {
        var rows = store.db.query("""
                SELECT r.stall_id,r.lot_id,l.ingredient_id,m.unit,r.received_at,
                       r.accepted=1 AND NOT effective_pause AND l.external_code IS NOT NULL usable, r.returned>0
                FROM trace_receipt r JOIN trace_lot l ON l.id=r.lot_id
                JOIN trace_material m ON m.source=l.source AND m.ingredient_id=l.ingredient_id
                WHERE r.source=? AND r.id=? FOR UPDATE OF r,l
                """.replace("effective_pause",PAUSED),(rs,n)-> new Stock(rs.getLong(1),rs.getLong(2),rs.getLong(3),rs.getString(4),
                rs.getObject(5,LocalDateTime.class),rs.getBoolean(6),rs.getBoolean(7)),src,id);
        require(!rows.isEmpty(),"验收单不属于当前账本");
        Stock stock = rows.get(0);
        scope(stock.site);
        return stock;
    }

    private void deduct(String src, long id, BigDecimal qty, boolean returned) {
        require(store.db.update("""
                UPDATE trace_receipt SET available=available-?,returned=returned+?
                WHERE id=? AND source=? AND accepted=1 AND available>=?
                """,qty,returned ? qty : BigDecimal.ZERO,id,src,qty)==1,"验收单余量不足或已拒收，请刷新后核对");
    }

    public long move(Ledger ledger, String key, long id, Movement dto, boolean transfer) {
        if (transfer) admin();
        String src = ledger.name();
        return record(ledger,key,transfer?"TRANSFER":"RETURN",id,dto,() -> {
            Stock st = stock(src,id);
            amount(st.unit,dto.quantity());
            require(!dto.occurredAt().isBefore(st.arrival) && !dto.occurredAt().isAfter(LocalDateTime.now()),"时间应在到货后且不晚于当前时间");
            require(transfer == (dto.destination()!=null),"请核对调拨目标");
            if (!transfer && st.hasReturns) {
                // stock() 持有验收单行锁。补证合批后原退货事件仍使用旧批次 ID，按原验收单核对。
                var vouchers = store.db.queryForList("""
                        SELECT JSON_UNQUOTE(JSON_EXTRACT(payload,'$.ticket')) FROM trace_event
                        WHERE source=? AND action='RETURN' AND target_id=? AND result_id IS NOT NULL
                          AND (lot_id=? OR lot_id IN (
                            SELECT target_id FROM trace_event WHERE source=? AND lot_id=? AND action='CONFIRM'))
                        """,String.class,src,id,st.lot,src,st.lot);
                String ticket = dto.ticket().strip();
                require(vouchers.stream().noneMatch(v -> v != null && ticket.equals(v.strip())),
                        "该验收单已登记此退货凭证，请核对操作记录，分次退货请使用不同凭证号");
            }
            deduct(src,id,dto.quantity(),!transfer);
            if (!transfer) return new Change(id,st.site,st.lot,null,dto.reason());
            require(st.usable && st.site!=dto.destination(),"该批次暂不可用或目标与来源相同");
            long dest = receipt(src,st.lot,dto.destination(),siteName(dto.destination()),id,dto.occurredAt(),
                    true,dto.quantity(),dto.ticket());
            return new Change(dest,st.site,st.lot,null,dto.reason());
        });
    }

    public long serve(Ledger ledger, String key, Serving dto) {
        scope(dto.stallId());
        String src = ledger.name();
        return record(ledger,key,"SERVE",null,dto,() -> {
            require(dto.endsAt().isAfter(dto.startsAt()) && !dto.startsAt().isAfter(LocalDateTime.now()),
                    "开始时间不能晚于现在，结束时间须晚于开始时间");
            var dish = store.one("SELECT dish_name FROM food_dish WHERE id=? AND stall_id=? AND status=1 FOR SHARE",
                    dto.dishId(),dto.stallId());
            var recipe = store.list("""
                    SELECT r.ingredient_id id,i.name,r.proportion,r.dosage_mg dosageMg,r.is_raw isRaw
                    FROM dish_ingredient_relation r JOIN food_ingredient i ON i.id=r.ingredient_id
                    WHERE r.dish_id=? ORDER BY r.ingredient_id FOR SHARE
                    """,dto.dishId());
            long run = store.insert("""
                    INSERT INTO trace_run(source,stall_id,stall_name,scene,dish_id,dish_name,recipe,meal,pot,
                       starts_at,ends_at,complete,operator_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
                    """,src,dto.stallId(),siteName(dto.stallId()),dto.scene().name(),dto.dishId(),dish.get("dish_name"),
                    store.encode(recipe),dto.meal().name(),dto.pot().strip(),dto.startsAt(),dto.endsAt(),
                    dto.complete(),UserContext.getCurrentUserId());
            applyUsage(src,run,dto.stallId(),dto.startsAt(),dto.items(),dto.complete());
            return new Change(run,dto.stallId(),null,run,null);
        });
    }

    // Called under the incident's exclusive ledger lock for a verified, previously missing usage.
    void reconcile(Ledger ledger,long incident,long event,IncidentCommand.HistoryUse usage,String note) {
        admin();
        var src=ledger.name();
        record(ledger,"incident:"+event,"RECONCILE",usage.runId(),usage,()->{
            require(!store.list("""
                    SELECT 1 FROM incident_scope_item i JOIN incident_event e
                      ON e.incident_id=i.incident_id AND e.revision=i.revision AND e.action='DISPATCH'
                    JOIN incident_lot h ON h.incident_id=i.incident_id AND h.held=1
                    JOIN trace_receipt r ON r.lot_id=h.lot_id
                    WHERE i.incident_id=? AND i.source=? AND i.run_id=? AND r.id=?
                    """,incident,src,usage.runId(),usage.receiptId()).isEmpty(),
                    "只能补证首次派发时已在范围内的锅次，不能在暂停后新增领用");
            Stock st=stock(src,usage.receiptId());
            amount(st.unit,usage.quantity());
            deduct(src,usage.receiptId(),usage.quantity(),false);
            store.db.update("INSERT INTO trace_usage(source,run_id,receipt_id,quantity) VALUES(?,?,?,?)",
                    src,usage.runId(),usage.receiptId(),usage.quantity());
            require(store.db.update("""
                    UPDATE trace_run SET revision=revision+1 WHERE source=? AND id=? AND stall_id=? AND complete=0
                    """,src,usage.runId(),st.site)==1,"请重新核对待查锅次");
            return new Change(usage.runId(),st.site,st.lot,usage.runId(),note);
        });
    }

    public long revise(Ledger ledger, String key, long id, Correction dto) {
        String src = ledger.name();
        return record(ledger,key,"REVISE",id,dto,() -> {
            var run = store.one("""
                    SELECT stall_id,revision,DATE_FORMAT(starts_at,'%Y-%m-%dT%H:%i:%s') startTime
                    FROM trace_run WHERE id=? AND source=? FOR UPDATE
                    """,id,src);
            long site = number(run,"stall_id");
            scope(site);
            require(number(run,"revision")==dto.revision(),"记录已更新，请刷新后重新核对");
            applyUsage(src,id,site,LocalDateTime.parse((String)run.get("startTime")),dto.items(),dto.complete());
            store.db.update("UPDATE trace_run SET complete=?, revision=revision+1 WHERE id=?",dto.complete(),id);
            return new Change(id,site,null,id,dto.reason());
        });
    }

    private void applyUsage(String src,long run,long site,LocalDateTime start,List<Usage> items,boolean complete) {
        Map<Long, BigDecimal> old = new TreeMap<>();
        // 父锅次已插入或独占锁定，明细不存在时不对相邻锅次加间隙锁。
        store.db.query("SELECT receipt_id,quantity FROM trace_usage WHERE run_id=?",
                rs -> { old.put(rs.getLong(1),rs.getBigDecimal(2)); },run);
        Map<Long, BigDecimal> next = new TreeMap<>();
        for (Usage item : items) {
            require(next.put(item.receiptId(),item.quantity())==null,"请合并相同验收单的用量");
        }
        var receipts = new TreeSet<>(old.keySet());
        receipts.addAll(next.keySet());
        var used = new HashSet<Long>();
        // 锁顺序固定。暂停后允许冲回用量，但不能借更正增加消耗。
        for (long id : receipts) {
            Stock st = stock(src,id);
            require(st.site==site && !st.arrival.isAfter(start),"投料必须来自本门店且已在供餐开始前到货");
            if (next.containsKey(id)) {
                amount(st.unit,next.get(id));
                used.add(st.ingredient);
            }
            BigDecimal delta = next.getOrDefault(id,BigDecimal.ZERO).subtract(old.getOrDefault(id,BigDecimal.ZERO));
            if (delta.signum()>0) {
                require(st.usable,"批次未核实、已拒收或暂停中，不能新增用量");
                deduct(src,id,delta,false);
            } else if (delta.signum()<0) {
                store.db.update("UPDATE trace_receipt SET available=available-? WHERE id=?",delta,id);
            }
        }
        if (complete) {
            List<Long> expected = store.db.queryForList("""
                    SELECT item.id FROM trace_run s JOIN JSON_TABLE(s.recipe,'$[*]' COLUMNS(id BIGINT PATH '$.id')) item
                    WHERE s.id=?
                    """,Long.class,run);
            require(!expected.isEmpty() && used.containsAll(expected),"配方原料未全部核实，请补齐投料或先存为待核实");
        }
        store.db.update("DELETE FROM trace_usage WHERE run_id=?",run);
        store.db.batchUpdate("INSERT INTO trace_usage(source,run_id,receipt_id,quantity) VALUES(?,?,?,?)",
                next.entrySet().stream().map(e-> new Object[]{src,run,e.getKey(),e.getValue()}).toList());
    }

    public long linkReview(Ledger source, String key, long id, Review dto) {
        admin();
        require(source==Ledger.FIELD,"演示记录不能关联正式巡检");
        return record(source,key,"LINK",id,dto,() -> {
            var run = store.one("SELECT stall_id,dish_id,served_on,inspection_id FROM trace_run WHERE source='FIELD' AND id=? FOR UPDATE",id);
            if (dto.inspectionId()!=null) {
                require(run.get("inspection_id")==null || number(run,"inspection_id")==dto.inspectionId(),
                        "该锅已关联其他巡检，请核实原始凭据并先解除旧关联");
                require(!store.list("""
                        SELECT h.id FROM hazard_inspection_log h WHERE h.id=? AND h.stall_id=? AND h.dish_id=?
                        AND DATE(h.create_time)=? AND
                        """+ON_SITE_MODEL+" FOR UPDATE",dto.inspectionId(),run.get("stall_id"),run.get("dish_id"),run.get("served_on")).isEmpty(),
                        "请选择同一门店、菜品、日期且有模型证据的现场巡检单");
                require(store.list("SELECT id FROM trace_run WHERE inspection_id=? AND id<>?",dto.inspectionId(),id).isEmpty(),
                        "该巡检已关联其他锅次，请重新核实");
            }
            store.db.update("UPDATE trace_run SET inspection_id=? WHERE id=?",dto.inspectionId(),id);
            return new Change(id,number(run,"stall_id"),null,id,dto.reason());
        });
    }
}
