package com.campus.foodsurveillance.service;

import com.campus.foodsurveillance.annotation.OwnerChange.Kind;
import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.controller.MerchantAccessController.Assignment;
import com.campus.foodsurveillance.controller.SiteAdminController.Status;
import com.campus.foodsurveillance.controller.SiteAdminController.Kick;
import com.campus.foodsurveillance.dto.AiReviewSubmitDTO;
import com.campus.foodsurveillance.dto.RectificationDTO;
import com.campus.foodsurveillance.model.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import org.aspectj.lang.ProceedingJoinPoint;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.event.EventListener;
import com.campus.foodsurveillance.service.impl.InspectionWorkflow;
import com.campus.foodsurveillance.context.UserContext;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.interceptor.TransactionAspectSupport;

import java.util.List;
import java.util.Map;

/** Only allowlisted business fields may enter this journal. Never copy DTOs, request bodies or headers. */
@Service
@ConditionalOnProperty(name="food.public-site", havingValue="true")
@RequiredArgsConstructor
public class ChangeJournal {
    private final JdbcTemplate db;
    private final ObjectMapper json;
    private final SiteAccounts accounts;
    private final org.springframework.beans.factory.ObjectProvider<FoodDishService> dishes;
    private final CanteenStallService stalls;

    /** Undo only a latest change whose current row still matches the recorded post-image. */
    @Transactional(propagation = Propagation.MANDATORY)
    public Result<Void> undo(long entry) throws java.io.IOException {
        var items = db.queryForList("""
                SELECT action,target_id,CAST(before_state AS CHAR) previous FROM site_admin_change
                WHERE id=? AND action IN ('STALL_STATUS','DISH_STATUS','DISH_EDIT') AND before_state IS NOT NULL
                FOR UPDATE""", entry);
        if (items.isEmpty()) return Result.error(409, "此变更不可直接恢复");
        Map<String,Object> row = items.get(0);
        Kind kind = Kind.valueOf((String)row.get("action"));
        long id = ((Number)row.get("target_id")).longValue();
        Object current = snapshot(kind, id);
        String encoded = json.writeValueAsString(current);
        String group = kind == Kind.STALL_STATUS ? "('STALL_STATUS','UNDO_STALL_STATUS')"
                : "('DISH_STATUS','DISH_EDIT','UNDO_DISH_EDIT','UNDO_DISH_STATUS')";
        Long latest = db.queryForObject("SELECT MAX(id) FROM site_admin_change WHERE target_id=? AND action IN " + group,
                Long.class,id);
        if (current == null || latest == null || latest != entry || !Integer.valueOf(1).equals(db.queryForObject(
                "SELECT after_state=CAST(? AS JSON) FROM site_admin_change WHERE id=?", Integer.class, encoded, entry))) {
            return Result.error(409, "此记录已有后续变更，请核对当前版本，未覆盖新数据");
        }
        var old = json.readTree((String)row.get("previous"));
        if (kind == Kind.STALL_STATUS) {
            if (!stalls.updateStatusAndEvict(id, old.required("status").asInt())) throw new IllegalStateException("门店恢复失败");
        } else if (kind == Kind.DISH_STATUS) {
            if (!dishes.getObject().updateStatusAndEvict(id, old.required("status").asInt()))
                throw new IllegalStateException("菜品恢复失败");
        } else {
            if (!old.required("recipe").isArray()) throw new IllegalStateException("配方记录不完整");
            // Restore only the original business fields. Preserve the dish ID and all historical ledger references.
            var data = json.convertValue(old, new com.fasterxml.jackson.core.type.TypeReference<Map<String,Object>>() {});
            db.update("""
                    UPDATE food_dish SET stall_id=?,dish_name=?,category=?,price=?,cooking_method=?,shelf_life_hours=?,
                    storage_temp=?,status=?,data_domain=?,energy_kcal=?,protein_g=?,fat_g=?,sodium_mg=?,sugar_g=? WHERE id=?
                    """,data.get("stall_id"),data.get("dish_name"),data.get("category"),data.get("price"),
                    data.get("cooking_method"),data.get("shelf_life_hours"),data.get("storage_temp"),data.get("status"),
                    data.get("data_domain"),data.get("energy_kcal"),data.get("protein_g"),data.get("fat_g"),
                    data.get("sodium_mg"),data.get("sugar_g"),id);
            db.update("DELETE FROM dish_ingredient_relation WHERE dish_id=?",id);
            for (var item : old.get("recipe")) {
                var ingredient = json.convertValue(item, new com.fasterxml.jackson.core.type.TypeReference<Map<String,Object>>() {});
                db.update("""
                        INSERT INTO dish_ingredient_relation(dish_id,ingredient_id,proportion,dosage_mg,is_raw)
                        VALUES(?,?,?,?,?)""", id,ingredient.get("ingredient_id"),ingredient.get("proportion"),
                        ingredient.get("dosage_mg"),ingredient.get("is_raw"));
            }
            var service = dishes.getObject();
            service.evictDishCaches(id,old.required("stall_id").asLong());
            service.evictDishCaches(id,json.valueToTree(current).required("stall_id").asLong());
        }
        String restored = json.writeValueAsString(snapshot(kind, id));
        if (!Integer.valueOf(1).equals(db.queryForObject(
                "SELECT before_state=CAST(? AS JSON) FROM site_admin_change WHERE id=?", Integer.class, restored, entry)))
            throw new IllegalStateException("恢复结果与原记录不符");
        db.update("INSERT INTO site_admin_change(operator_id,action,target_id,before_state,after_state) VALUES(1,?,?,?,?)",
                "UNDO_" + kind.name(),id,encoded,restored);
        return Result.success();
    }

    @EventListener
    public void onInspection(InspectionWorkflow.Recorded event) {
        if (!UserContext.isAdmin()) return;
        db.update("""
                INSERT INTO site_admin_change(operator_id,action,target_id,before_state,after_state)
                VALUES(1,?,?,JSON_OBJECT('stallId',?,'score',?),JSON_OBJECT('stallId',?,'score',?,'status',?))
                """, "INSPECT_" + event.source(), event.id(), event.stallId(), event.before(),
                event.stallId(), event.after(), event.status());
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void createdDish(long id) {
        try {
            db.update("INSERT INTO site_admin_change(operator_id,action,target_id,after_state) VALUES(1,'DISH_CREATE',?,?)",
                    id, json.writeValueAsString(snapshot(Kind.DISH_CREATE, id)));
        } catch (java.io.IOException ex) { throw new IllegalStateException("无法记录菜品变更",ex); }
    }

    @Transactional(isolation = Isolation.READ_COMMITTED, rollbackFor = Throwable.class)
    public Object execute(ProceedingJoinPoint call, Kind kind, long version) throws Throwable {
        // Serialize with sign-in/revocation before acquiring locks on the business records.
        db.queryForObject("SELECT id FROM sys_user WHERE id=1 AND role='ADMIN' FOR UPDATE", Long.class);
        var owner = accounts.lockedAccess(1);
        if (owner.suspended() || owner.version() != version) return Result.error(401, "站主会话已失效");
        Long target = target(call.getArgs());
        if (kind == Kind.UNDO) return call.proceed();
        Object before = snapshot(kind, target);
        var result = (Result<?>) call.proceed();
        if (result.getCode() != 200) {
            TransactionAspectSupport.currentTransactionStatus().setRollbackOnly();
            return result;
        }
        Object data = result.getData();
        if (target == null && kind != Kind.RECEIPTS_IMPORT) target = createdId(data);
        Object after = switch (kind) {
            case RECEIPTS_IMPORT -> Map.of("received", data);
            case REHEARSAL -> Map.of("source","DEMO","installed",true);
            default -> snapshot(kind, target);
        };
        db.update("""
                INSERT INTO site_admin_change(operator_id,action,target_id,before_state,after_state)
                VALUES(1,?,?,?,?)
                """, kind.name(), target, before == null ? null : json.writeValueAsString(before),
                after == null ? null : json.writeValueAsString(after));
        return result;
    }

    private Long target(Object[] args) {
        for (Object value : args) {
            if (value instanceof Long id) return id;
            if (value instanceof Status status) return status.id();
            if (value instanceof Kick kick) return kick.id();
            if (value instanceof Assignment assignment) return assignment.id();
            if (value instanceof AiReviewSubmitDTO review) return review.getInspectionId();
            if (value instanceof RectificationDTO rectify) return rectify.getInspectionId();
        }
        return null;
    }

    private Long createdId(Object data) {
        if (data instanceof Long key) return key;
        if (data instanceof JobPosition row) return row.getId();
        if (data instanceof CanteenStall row) return row.getId();
        if (data instanceof FoodDish row) return row.getId();
        if (data instanceof FoodIngredient row) return row.getId();
        if (data instanceof EarlyWarningBulletin row) return row.getId();
        return null;
    }

    private Object snapshot(Kind kind, Long id) {
        if (kind == Kind.POLICY) return db.queryForList("""
                SELECT id,policy_mode,auto_bulletin_threshold,pending_order_threshold,review_confidence_floor,
                       auto_bulletin_enabled,force_rule_fallback,default_scan_temp,default_scan_hours
                FROM sys_ai_policy_config ORDER BY id FOR UPDATE
                """);
        if (id == null) return null;
        String sql = switch (kind) {
            case ACCOUNT_STATUS, ASSIGN_STALL, FORCE_LOGOUT -> """
                    SELECT u.role,u.stall_id,IFNULL(a.suspended,0) suspended,IFNULL(a.access_version,0) version
                    FROM sys_user u LEFT JOIN site_account_state a ON a.user_id=u.id WHERE u.id=?""";
            case STALL_CREATE, STALL_STATUS -> "SELECT stall_name,status FROM canteen_stall WHERE id=?";
            case DISH_CREATE, DISH_EDIT, DISH_STATUS -> """
                    SELECT stall_id,dish_name,category,price,cooking_method,shelf_life_hours,storage_temp,
                           status,data_domain,energy_kcal,protein_g,fat_g,sodium_mg,sugar_g FROM food_dish WHERE id=?""";
            case JOB_ARCHIVE, JOB_RESTORE, JOB_CREATE -> """
                    SELECT j.title,(a.job_id IS NOT NULL) archived FROM job_position j
                    LEFT JOIN site_archived_job a ON j.id=a.job_id WHERE j.id=?""";
            case PUBLISH, REVOKE -> "SELECT level,target_stall_id,status FROM early_warning_bulletin WHERE id=?";
            case INGREDIENT_CREATE -> "SELECT name,hazard_level FROM food_ingredient WHERE id=?";
            case RECTIFY, REVIEW -> "SELECT inspection_status,stall_id,ml_predicted_level FROM hazard_inspection_log WHERE id=?";
            case INCIDENT_CREATE, INCIDENT_CHANGE -> "SELECT source,state,version,scope_version FROM incident WHERE id=?";
            case SUPPLIER_CREATE, SUPPLIER_STATE -> "SELECT source,active FROM trace_supplier WHERE id=?";
            case RECEIVE, TRANSFER, RETURN_STOCK -> "SELECT source,lot_id,quantity,available,returned FROM trace_receipt WHERE id=?";
            case LOT_STATE, LOT_CONFIRM -> "SELECT source,paused,supplier_id,ingredient_id FROM trace_lot WHERE id=?";
            case SERVE, RUN_REVISE, RUN_REVIEW -> "SELECT source,revision,complete,inspection_id FROM trace_run WHERE id=?";
            default -> throw new IllegalStateException("缺少审计字段定义");
        };
        List<Map<String,Object>> rows = db.queryForList(sql + " FOR UPDATE", id);
        if (rows.isEmpty()) return null;
        var row = rows.get(0);
        if (kind == Kind.DISH_EDIT || kind == Kind.DISH_CREATE) row.put("recipe", db.queryForList("""
                SELECT ingredient_id,proportion,dosage_mg,is_raw FROM dish_ingredient_relation
                WHERE dish_id=? ORDER BY id FOR UPDATE""", id));
        return row;
    }
}
