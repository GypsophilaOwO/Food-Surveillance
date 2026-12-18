package com.campus.foodsurveillance.trace;

import com.campus.foodsurveillance.trace.IncidentCommand.*;
import com.campus.foodsurveillance.trace.TraceCommand.Ledger;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.List;

import static com.campus.foodsurveillance.trace.IncidentCommand.Action.*;
import static com.campus.foodsurveillance.trace.TraceCommand.Ledger.DEMO;
import static com.campus.foodsurveillance.trace.TraceStore.*;

/** Rehearsals only use trace_demo.py fixtures. Ordinary lifecycle rules apply to every step. */
@Service
@RequiredArgsConstructor
public class IncidentRehearsal {
    private final TraceStore store;
    private final IncidentScope scopes;
    private final IncidentService service;
    public static final String PREFIX = "rehearsal250:";

    private enum Stage { REVIEW_SCOPE, SIGNED, MULTI_SITE, RETURNED, SUBMITTED, CLOSED, CANCELLED }
    private record Scenario(String scene, String title, String ingredient, String clue, Stage stage, String... lots) {}

    private static final List<Scenario> PACK = List.of(
        new Scenario("RESTAURANT", "社会餐厅 · 鸡蛋混批与缺单", "鸡蛋",
            "核对两批鸡蛋的投料记录。混用一锅只计一次，缺领料单的锅次要单独核实。", Stage.REVIEW_SCOPE, "D21-EGG-A", "D21-EGG-B"),
        new Scenario("DELIVERY", "外卖快餐 · 冷链交接异常", "三文鱼刺身",
            "配送交接单缺少温度记录。门店已签收排查任务，需核对冷链凭据和库存。", Stage.SIGNED, "D21-6-001"),
        new Scenario("CENTRAL", "中央厨房 · 同批原料分送两店", "莲藕",
            "两处收货点共用一个来货批次。逐店核对收货量、用量和剩余库存，不能合并签收。", Stage.MULTI_SITE, "D21-6-054"),
        new Scenario("RETAIL", "商超熟食 · 核桃过敏原标识补证", "核桃仁",
            "门店反馈吐司标签需要复查，核对投料和包装留样。", Stage.RETURNED, "D21-6-022"),
        new Scenario("CAMPUS", "校园餐饮 · 湿米粉到货凭证复核", "湿米粉/河粉",
            "收货交接时间存疑，核对到货单与领料时间。门店已补交清点记录。", Stage.SUBMITTED, "D21-6-032"),
        new Scenario("CATERING", "企业团餐 · 甜玉米供应批次复盘", "甜玉米",
            "供应商提示核对配送批次。复查从门店清点到结案后解除限制的操作。", Stage.CLOSED, "D21-6-038"),
        new Scenario("COMMUNITY", "社区助餐 · 海鱼批次误报排除", "海鱼(带鱼/黄鱼)",
            "核对供货通知中的供货方及外包装编号，确认是否属于本店收货批次。", Stage.CANCELLED, "D21-6-030")
    );

    public record Result(int created, List<Long> ids) {}

    @Transactional(isolation=Isolation.READ_COMMITTED)
    public Result install(Ledger source) {
        admin();
        require(source == DEMO, "演练只能在模拟账本初始化");
        // Serializes concurrent installs, including different administrators and lost responses.
        store.guard(DEMO.name(), true);
        var ids = new ArrayList<Long>();
        int created = 0;
        for (var scenario : PACK) {
            String key = PREFIX + scenario.scene();
            var prior = store.db.queryForList("""
                    SELECT incident_id FROM incident_event
                    WHERE source='DEMO' AND action='CREATE' AND request_key=?
                    """, Long.class, key);
            require(prior.size() <= 1, "演练标识冲突，请核对已有事件");
            if (prior.isEmpty()) {
                ids.add(prepare(scenario, key));
                created++;
            } else ids.add(prior.get(0));
        }
        return new Result(created, List.copyOf(ids));
    }

    private long prepare(Scenario s, String key) {
        var ids = new ArrayList<Long>();
        for (String code : s.lots()) {
            var lot = store.db.queryForList("""
                    SELECT l.id FROM trace_lot l
                    WHERE l.source='DEMO' AND l.code=? AND l.ingredient_name=?
                      AND EXISTS (SELECT 1 FROM trace_receipt r WHERE r.lot_id=l.id AND r.source='DEMO'
                                  AND r.accepted=1 AND r.operator_id=0 AND r.ticket LIKE CONCAT(l.code,'-S%'))
                    """, Long.class, code, s.ingredient());
            require(lot.size()==1, "缺少原始模拟验收记录 " + code + "，请先核对模拟账本");
            ids.add(lot.get(0));
        }
        var scope = scopes.build(DEMO.name(), ids);
        var sites = scope.sites();
        require(sites.size()==(s.stage()==Stage.MULTI_SITE ? 2 : 1) &&
                scope.runs().stream().anyMatch(r -> r.confirmed() && s.scene().equals(r.scene())) &&
                scope.receipts().stream().allMatch(r -> r.parentId()==null && r.ticket().startsWith(r.code()+"-S")),
                "演练收货或供餐范围已变化，请核对 " + s.lots()[0]);
        String digest = scopes.digest(scope);
        long id = service.create(DEMO, key, new Create(ids, "【模拟】" + s.title(), "模拟演练",
                "演练处置组", "【模拟线索】" + s.clue(), digest));
        var steps = new Steps(id, key, digest);
        if (s.stage()==Stage.REVIEW_SCOPE) return id;
        if (s.stage()==Stage.CANCELLED) {
            steps.apply(CANCEL, "供货通知与本店验收批号不符，撤销本次核查");
            return id;
        }
        steps.apply(DISPATCH, "核对收货与投料范围，暂停本批次领用并按门店派发");
        long site = sites.keySet().iterator().next();
        steps.apply(SIGN, "接收核查清单，开始逐单清点", site, null, null);
        if (s.stage()==Stage.SIGNED) return id;
        var local = scope.forSite(site);
        require(local.runs().stream().noneMatch(IncidentScope.MealRun::needsCheck),
                "存在待核实投料，无法生成模拟回执，请核对 " + s.lots()[0]);
        var lines = local.receipts().stream()
                .map(r -> new Count(r.receiptId(), r.available(), r.available(), "")).toList();
        steps.apply(SUBMIT, "演练假设实盘与账面相符，结余已全部隔离", site, null, new Evidence(lines, List.of(), null));
        if (s.stage()==Stage.RETURNED) {
            steps.apply(RETURN, "请补充该批吐司的包装标识和留样核对记录", site, null, null);
        } else if (s.stage()!=Stage.SUBMITTED) {
            steps.apply(APPROVE, "已逐单复核本店投料及清点回执", site, null, null);
            if (s.stage()==Stage.CLOSED) {
                steps.apply(CLOSE, "全部门店完成核对，归档处置记录");
                steps.apply(RELEASE, "模拟复查完成，单独解除本事件限制", null, ids.get(0), null);
            }
        }
        return id;
    }

    private final class Steps {
        final long id;
        final String key, digest;
        int version = 1;
        Steps(long id, String key, String digest) {
            this.id = id;
            this.key = key;
            this.digest = digest;
        }
        void apply(Action action, String reason) {
            apply(action, reason, null, null, null);
        }
        void apply(Action action, String reason, Long site, Long lot, Evidence evidence) {
            var change = new Change(action, version, "【模拟】" + reason, site, lot, digest,
                    evidence, null, null, null, 168, null);
            service.change(DEMO, id, key + ":" + version, change);
            version++;
        }
    }
}
