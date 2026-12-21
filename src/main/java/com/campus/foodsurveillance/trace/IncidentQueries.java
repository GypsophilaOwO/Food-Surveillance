package com.campus.foodsurveillance.trace;

import com.campus.foodsurveillance.trace.TraceCommand.Ledger;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.util.*;

import static com.campus.foodsurveillance.trace.TraceStore.*;

@Service
@RequiredArgsConstructor
@Transactional(readOnly=true)
public class IncidentQueries {
    private final TraceStore store;
    private final IncidentScope ranges;

    public Map<String,Object> preview(Ledger source,List<Long> lotIds) {
        return preview(source,lotIds,null);
    }

    public Map<String,Object> preview(Ledger source,List<Long> lotIds,Long inspectionId) {
        admin();
        var snapshot=ranges.withInspection(source.name(),ranges.build(source.name(),lotIds),inspectionId,false);
        if (snapshot.inspection()!=null) {
            return Map.of("scope",snapshot.view(),"digest",ranges.digest(snapshot),"inspection",snapshot.inspection());
        }
        return Map.of("scope",snapshot.view(),"digest",ranges.digest(snapshot));
    }

    private static final String HEADER="""
            i.id,i.title,i.state,i.version,i.scope_version revision,
            DATE_FORMAT(i.created_at,'%Y-%m-%d %H:%i:%s') createdAt,
            DATE_FORMAT(i.updated_at,'%Y-%m-%d %H:%i:%s') updatedAt
            """;
    private static final String SITE="""
            AND (? IS NULL OR EXISTS(SELECT 1 FROM recall_task t
            WHERE t.incident_id=i.id AND t.revision=i.scope_version AND t.stall_id=?))
            """;

    public List<Map<String,Object>> list(Ledger source) {
        Long site=queryScope(source, null);
        return store.list("SELECT "+HEADER+"""
                ,(SELECT COUNT(*) FROM recall_task t WHERE t.incident_id=i.id AND t.revision=i.scope_version
                  AND (? IS NULL OR t.stall_id=?)) tasks,
                (SELECT COUNT(*) FROM recall_task t WHERE t.incident_id=i.id AND t.revision=i.scope_version
                  AND (? IS NULL OR t.stall_id=?) AND t.state='APPROVED') approved,
                (SELECT COUNT(*) FROM recall_task t WHERE t.incident_id=i.id AND t.revision=i.scope_version
                  AND (? IS NULL OR t.stall_id=?) AND t.state<>'APPROVED' AND t.due_at<NOW()) overdue,
                (SELECT GROUP_CONCAT(DISTINCT t.state ORDER BY t.state) FROM recall_task t
                  WHERE t.incident_id=i.id AND t.revision=i.scope_version AND (? IS NULL OR t.stall_id=?)) taskStates,
                (SELECT SUBSTRING_INDEX(e.request_key,':',-1) FROM incident_event e
                  WHERE e.incident_id=i.id AND e.version=1 AND e.source='DEMO'
                  AND e.action='CREATE' AND e.request_key LIKE ?) rehearsalScene
                FROM incident i WHERE i.source=?
                """+SITE+" ORDER BY FIELD(i.state,'ACTIVE','DRAFT','CLOSED','CANCELLED'),i.updated_at DESC,i.id DESC",
                site,site,site,site,site,site,site,site,IncidentRehearsal.PREFIX+"%",source.name(),site,site);
    }

    public Map<String,Object> detail(Ledger source,long id,Integer requested) {
        String src=source.name();
        Long site=queryScope(source, null);
        if(requested!=null) admin();
        String extra=site==null?",i.origin,i.clue,i.owner_name owner,i.opened_by openedBy ":" ";
        var row=store.one("SELECT "+HEADER+extra+" FROM incident i WHERE i.source=? AND i.id=? "+SITE,src,id,site,site);
        int latest=(int)number(row,"revision");
        int rev=requested==null?latest:requested;
        var saved=store.one("""
                SELECT digest,CAST(snapshot AS CHAR) snapshot,DATE_FORMAT(created_at,'%Y-%m-%d %H:%i:%s') savedAt
                FROM incident_scope WHERE incident_id=? AND revision=?
                """,id,rev);
        var snapshot=ranges.read((String)saved.get("snapshot"));
        row.put("savedAt",saved.get("savedAt"));
        row.put("scope",snapshot.forSite(site).view());
        row.put("viewRevision",rev);
        if(rev==latest) {
            var current=ranges.build(src,snapshot.lots());
            String digest=ranges.digest(current);
            boolean stale=!digest.equals(saved.get("digest"));
            row.put("stale",stale);
            if(site==null) {
                row.put("digest",digest);
                if(stale) row.put("current",current.view());
            }
        }
        if(site==null) {
            var link=rev==1 ? snapshot.inspection() : ranges.opening(id);
            if (link!=null) row.put("inspection",link);
            row.put("holds",store.list("""
                    SELECT l.id lotId,l.code,l.paused manualPaused,il.held,
                      (SELECT COUNT(*) FROM incident_lot other WHERE other.lot_id=il.lot_id AND other.held=1
                        AND other.incident_id<>il.incident_id) otherHolds
                    FROM incident_lot il JOIN trace_lot l ON il.lot_id=l.id
                    WHERE il.incident_id=? ORDER BY l.id
                    """,id));
            row.put("notices",store.list("""
                    SELECT id,revision,content,contact,state,author_id authorId,approved_by approvedBy,
                    DATE_FORMAT(published_at,'%Y-%m-%d %H:%i') publishedAt FROM incident_notice
                    WHERE incident_id=? ORDER BY id DESC
                    """,id));
        }
        row.put("tasks",store.list("""
                SELECT id,stall_id stallId,stall_name stallName,state,signed_by signedBy,
                       DATE_FORMAT(signed_at,'%Y-%m-%d %H:%i') signedAt,DATE_FORMAT(due_at,'%Y-%m-%d %H:%i') dueAt,
                       (state<>'APPROVED' AND due_at<NOW()) overdue
                FROM recall_task WHERE incident_id=? AND revision=? AND (? IS NULL OR stall_id=?) ORDER BY stall_id
                """,id,rev,site,site));
        row.put("evidence",store.list("""
                SELECT r.id,r.task_id taskId,r.operator_id operatorId,r.evidence,CAST(r.reconciliation AS CHAR) details,
                       r.media_type mediaType,DATE_FORMAT(r.created_at,'%Y-%m-%d %H:%i:%s') createdAt
                FROM recall_task t JOIN recall_receipt r ON r.task_id=t.id
                WHERE t.incident_id=? AND t.revision=? AND (? IS NULL OR t.stall_id=?) ORDER BY r.id DESC
                """,id,rev,site,site));
        row.put("events",store.list("""
                SELECT version,revision,operator_id operatorId,action,reason,lot_id lotId,stall_id stallId,
                       DATE_FORMAT(created_at,'%Y-%m-%d %H:%i:%s') createdAt
                FROM incident_event WHERE incident_id=? AND (? IS NULL OR stall_id=?) ORDER BY version DESC
                """,id,site,site));
        return row;
    }

    public record Picture(String mediaType,byte[] image) {}
    public Picture picture(Ledger source,long id,long receipt) {
        Long site=scope(null);
        var row=store.one("""
                SELECT r.media_type,r.image FROM recall_receipt r JOIN recall_task t ON r.task_id=t.id
                JOIN incident i ON i.id=t.incident_id
                WHERE i.source=? AND i.id=? AND r.id=? AND r.image IS NOT NULL AND (? IS NULL OR t.stall_id=?)
                """,source.name(),id,receipt,site,site);
        return new Picture((String)row.get("media_type"),(byte[])row.get("image"));
    }
}
