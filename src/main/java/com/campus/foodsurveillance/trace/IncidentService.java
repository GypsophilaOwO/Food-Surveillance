package com.campus.foodsurveillance.trace;

import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.exception.AccessDeniedException;
import com.campus.foodsurveillance.trace.IncidentCommand.*;
import com.campus.foodsurveillance.trace.TraceCommand.Ledger;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.util.*;

import static com.campus.foodsurveillance.trace.TraceStore.*;
import static com.campus.foodsurveillance.trace.IncidentCommand.Action.*;

@Service
@RequiredArgsConstructor
@Transactional(isolation=Isolation.READ_COMMITTED)
public class IncidentService {
    private final TraceStore store;
    private final IncidentScope ranges;
    private final RecallEvidence proofs;
    private final TraceService stock;

    private long actor() {
        Long id=UserContext.getCurrentUserId();
        require(id!=null,"请登录后操作");
        return id;
    }

    private Map<String,Object> reserve(String src,String key,String action,long id,Object body,String reason) {
        require(key!=null && key.matches("[a-zA-Z0-9_.:-]{1,80}"),"请提供有效的 Idempotency-Key");
        require(reason!=null && !reason.isBlank(),"请填写本次处理依据");
        String fingerprint=ranges.digest(List.of(action,id,body));
        store.db.update("""
                INSERT INTO incident_event(source,operator_id,request_key,fingerprint,action,reason)
                VALUES(?,?,?,?,?,?) ON DUPLICATE KEY UPDATE id=id
                """,src,actor(),key,fingerprint,action,reason.strip());
        var event=store.one("""
                SELECT id,fingerprint,incident_id,stall_id FROM incident_event
                WHERE source=? AND operator_id=? AND request_key=? FOR UPDATE
                """,src,actor(),key);
        require(fingerprint.equals(event.get("fingerprint")),"请求号已绑定其他内容，请核对原操作");
        if (event.get("incident_id")!=null) scope((Long)event.get("stall_id"));
        return event;
    }

    private long finish(Map<String,Object> event,long id,int version,int revision,Long site,Long lot) {
        store.db.update("""
                UPDATE incident_event SET incident_id=?,version=?,revision=?,stall_id=?,lot_id=? WHERE id=?
                """,id,version,revision,site,lot,event.get("id"));
        return id;
    }

    public long create(Ledger source,String key,Create body) {
        admin();
        String src=source.name();
        store.guard(src,true);
        var event=reserve(src,key,"CREATE",0,body,body.clue());
        if(event.get("incident_id")!=null) return number(event,"incident_id");
        var snapshot=ranges.withInspection(src,ranges.build(src,body.lotIds()),body.inspectionId(),true);
        require(ranges.digest(snapshot).equals(body.digest()),"预览后台账或巡检依据已变化，请刷新再立案");
        String origin=body.inspectionId()==null ? body.origin().strip() : "现场巡检";
        long id=store.insert("""
                INSERT INTO incident(source,title,origin,owner_name,clue,opened_by) VALUES(?,?,?,?,?,?)
                """,src,body.title().strip(),origin,body.owner().strip(),body.clue().strip(),actor());
        for(long lot:snapshot.lots()) store.db.update(
                "INSERT INTO incident_lot(incident_id,source,lot_id) VALUES(?,?,?)",id,src,lot);
        ranges.save(id,src,1,snapshot,actor());
        return finish(event,id,1,1,null,null);
    }

    public long change(Ledger source,long id,String key,Change body) {
        String src=source.name();
        Action action=body.action();
        boolean taskAction=Set.of(SIGN,SUBMIT,APPROVE,RETURN).contains(action);
        if(action!=SIGN && action!=SUBMIT) admin();
        if((action==SIGN || action==SUBMIT) && source==Ledger.FIELD && UserContext.isAdmin()) {
            throw new AccessDeniedException("正式任务须由绑定门店的负责人签收和提交");
        }
        if(taskAction) {
            require(body.stallId()!=null,"请选择任务所属门店");
            scope(body.stallId());
        }
        store.guard(src,true);
        var event=reserve(src,key,action.name(),id,body,body.reason());
        if(event.get("incident_id")!=null) return number(event,"incident_id");
        var head=store.one("""
                SELECT state,version,scope_version FROM incident WHERE source=? AND id=? FOR UPDATE
                """,src,id);
        int version=(int)number(head,"version");
        int revision=(int)number(head,"scope_version");
        require(version==body.version(),"事件已更新，请刷新后重新核对");
        String state=(String)head.get("state");
        boolean active="ACTIVE".equals(state);
        boolean closed="CLOSED".equals(state);
        boolean draft="DRAFT".equals(state);
        require(!"CANCELLED".equals(state),"该事件已撤销");
        var ids=store.db.queryForList("SELECT lot_id FROM incident_lot WHERE incident_id=? ORDER BY lot_id",Long.class,id);
        var current=ranges.build(src,ids);
        String digest=ranges.digest(current);
        String saved=store.db.queryForObject(
                "SELECT digest FROM incident_scope WHERE incident_id=? AND revision=?",String.class,id,revision);
        boolean changed=!digest.equals(saved);
        if(!Set.of(REFRESH,REOPEN,CANCEL,WITHDRAW,HOLD).contains(action)) {
            require(!changed,"台账范围已变化，须由监管员核对差异并更新范围");
        }
        switch(action) {
            case CANCEL -> {
                require(draft,"只允许撤销尚未派发的事件");
                state="CANCELLED";
            }
            case DISPATCH,REFRESH,REOPEN -> {
                require(digest.equals(body.digest()),"请重新查看当前范围再确认");
                if(action==DISPATCH) {
                    require(draft,"该事件已派发");
                    var link=ranges.opening(id);
                    if (link!=null) {
                        var verified=ranges.withInspection(src,current,link.inspectionId(),true);
                        require(link.equals(verified.inspection()),"立案后巡检依据已变化，请撤销草稿并重新核实");
                    }
                }
                if(action==REFRESH) require(changed && (active || draft),"没有待确认的变更，已结案事件请重开");
                if(action==REOPEN) require(closed,"只能重开已结案事件");
                if(action!=DISPATCH) ranges.save(id,src,++revision,current,actor());
                if(action!=REFRESH || active) {
                    state="ACTIVE";
                    store.db.update("UPDATE incident_lot SET held=1 WHERE incident_id=?",id);
                    int hours=body.dueHours()==null?24:body.dueHours();
                    for(var site:current.sites().entrySet()) store.db.update("""
                            INSERT INTO recall_task(incident_id,revision,stall_id,stall_name,due_at)
                            VALUES(?,?,?,?,TIMESTAMPADD(HOUR,?,NOW()))
                            """,id,revision,site.getKey(),site.getValue(),hours);
                }
            }
            case RECONCILE -> {
                require(active && body.history()!=null && digest.equals(body.digest()),"请先核对处置中的最新范围");
                var h=body.history();
                var run=current.runs().stream().filter(r->r.runId()==h.runId()).findFirst()
                        .orElseThrow(()->new IllegalArgumentException("该锅次不在范围内"));
                var receipt=current.receipts().stream().filter(r->r.receiptId()==h.receiptId()).findFirst()
                        .orElseThrow(()->new IllegalArgumentException("验收单不在范围内"));
                require(run.stallId()==receipt.stallId() && receipt.receivedAt().compareTo(run.startsAt())<=0 &&
                        run.matches().stream().anyMatch(m->m.lotId()==receipt.lotId() && m.receiptId()==null),
                        "仅可补录到货后本店待核实的历史批次");
                require(body.reason().length()<=160,"请在 160 字内说明领料凭证与核查依据");
                String note="事件 #"+id+" · 锅次 #"+run.runId()+" · 验收单 #"+h.receiptId()+" · "+
                        h.quantity().toPlainString()+receipt.unit()+" · "+body.reason().strip();
                stock.reconcile(source,id,number(event,"id"),h,note);
                store.db.update("UPDATE incident_event SET reason=? WHERE id=?",note,event.get("id"));
                // Preserve the previous scope until the reviewer accepts the differences and reissues tasks.
            }
            case SIGN,SUBMIT,APPROVE,RETURN -> {
                require(active,"当前事件未处于处置阶段");
                task(id,revision,body,current.forSite(body.stallId()));
            }
            case CLOSE -> {
                require(active,"仅处置中的事件可以结案");
                long approved=store.db.queryForObject("""
                        SELECT COUNT(*) FROM recall_task WHERE incident_id=? AND revision=? AND state='APPROVED'
                        """,Long.class,id,revision);
                require(approved>0 && approved==current.sites().size(),"所有门店须完成清点、候选锅次核实与监管复核");
                require(store.list("""
                        SELECT id FROM incident_notice WHERE incident_id=? AND state='PUBLISHED' AND revision<>?
                        """,id,revision).isEmpty(),"原公告范围已变化，请先撤回或更正公告");
                state="CLOSED";
            }
            case RELEASE,HOLD -> {
                require(closed && body.lotId()!=null,"请先完成复核并结案，再逐批调整限制");
                boolean hold=action==HOLD;
                require(store.db.update("""
                        UPDATE incident_lot SET held=? WHERE incident_id=? AND lot_id=? AND held<>?
                        """,hold,id,body.lotId(),hold)==1,"该批次不属于此事件或限制未变化");
            }
            case NOTICE,PUBLISH,WITHDRAW -> {
                require(active || closed,"派发后方可编辑公告");
                notice(id,source,revision,body,current);
            }
        }
        store.db.update("UPDATE incident SET state=?,version=version+1,scope_version=?,updated_at=NOW() WHERE id=?",
                state,revision,id);
        return finish(event,id,version+1,revision,taskAction?body.stallId():null,
                action==RELEASE || action==HOLD ? body.lotId():null);
    }

    private void task(long id,int revision,Change body,IncidentScope.Snapshot local) {
        var task=store.one("""
                SELECT id,state FROM recall_task WHERE incident_id=? AND revision=? AND stall_id=? FOR UPDATE
                """,id,revision,body.stallId());
        long taskId=number(task,"id");
        String state=(String)task.get("state");
        switch(body.action()) {
            case SIGN -> {
                require("OPEN".equals(state),"任务已签收");
                store.db.update("UPDATE recall_task SET state='SIGNED',signed_by=?,signed_at=NOW() WHERE id=?",actor(),taskId);
            }
            case SUBMIT -> {
                require("SIGNED".equals(state) || "RETURNED".equals(state),"请先签收任务，已提交的回执不能重复提交");
                proofs.record(taskId,actor(),body.reason(),body.evidence(),local);
                store.db.update("UPDATE recall_task SET state='SUBMITTED' WHERE id=?",taskId);
            }
            case APPROVE,RETURN -> {
                require("SUBMITTED".equals(state),"请等待门店提交最新回执");
                store.db.update("UPDATE recall_task SET state=? WHERE id=?",body.action()==APPROVE?"APPROVED":"RETURNED",taskId);
            }
            default -> throw new IllegalArgumentException("不支持的任务操作");
        }
    }

    private void notice(long id,Ledger source,int revision,Change body,IncidentScope.Snapshot current) {
        if(body.action()==NOTICE) {
            require(body.content()!=null && !body.content().isBlank() && body.contact()!=null && !body.contact().isBlank(),
                    "请填写公开文稿与咨询渠道");
            store.db.update("UPDATE incident_notice SET state='SUPERSEDED' WHERE incident_id=? AND state='DRAFT'",id);
            store.db.update("INSERT INTO incident_notice(incident_id,revision,content,contact,author_id) VALUES(?,?,?,?,?)",
                    id,revision,body.content().strip(),body.contact().strip(),actor());
            return;
        }
        require(source==Ledger.FIELD && body.noticeId()!=null,"模拟公告仅供内部预览");
        if(body.action()==WITHDRAW) {
            require(store.db.update("""
                    UPDATE incident_notice SET state='WITHDRAWN' WHERE incident_id=? AND id=? AND state='PUBLISHED'
                    """,id,body.noticeId())==1,"该公告未发布");
        } else {
            require(current.runs().stream().anyMatch(IncidentScope.MealRun::confirmed),"没有确认使用记录，不可发布餐次公告");
            store.db.update("UPDATE incident_notice SET state='SUPERSEDED' WHERE incident_id=? AND state='PUBLISHED'",id);
            require(store.db.update("""
                    UPDATE incident_notice SET state='PUBLISHED',approved_by=?,published_at=NOW()
                    WHERE incident_id=? AND id=? AND revision=? AND state='DRAFT'
                    """,actor(),id,body.noticeId(),revision)==1,"请核对最新范围并保存新文稿");
        }
    }
}
