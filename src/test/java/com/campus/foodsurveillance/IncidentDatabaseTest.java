package com.campus.foodsurveillance;

import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.exception.AccessDeniedException;
import com.campus.foodsurveillance.exception.ResourceNotFoundException;
import com.campus.foodsurveillance.trace.*;
import com.campus.foodsurveillance.trace.IncidentCommand.*;
import com.campus.foodsurveillance.trace.TraceCommand.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.nio.file.Path;
import java.time.LocalDateTime;
import java.util.*;
import java.util.concurrent.*;
import static com.campus.foodsurveillance.trace.TraceCommand.Ledger.*;
import static com.campus.foodsurveillance.trace.IncidentCommand.Action.*;
import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
@Transactional(isolation=Isolation.READ_COMMITTED)
@EnabledIfEnvironmentVariable(named="FOOD_TEST_MYSQL_DIR",matches=".+")
class IncidentDatabaseTest {
    @Autowired JdbcTemplate db;
    @Autowired TraceService stock;
    @Autowired TraceQueries trace;
    @Autowired IncidentService service;
    @Autowired IncidentQueries read;
    @Autowired IncidentRehearsal rehearsal;
    @Autowired org.springframework.transaction.PlatformTransactionManager transactions;
    final LocalDateTime start=LocalDateTime.now().minusDays(7).withHour(12).withNano(0);
    int seq;
    final String prefix="i230-"+UUID.randomUUID();
    Ledger source=DEMO;
    long a,b;
    @BeforeEach void setup() throws Exception {
        Path expected=Path.of(System.getenv("FOOD_TEST_MYSQL_DIR")).toRealPath();
        assertTrue(expected.getParent().getFileName().toString().startsWith("food-demo-"));
        assertEquals(expected,Path.of(db.queryForObject("SELECT @@datadir",String.class)).toRealPath());
        admin();
        a=lot("A"); b=lot("B");
    }
    @AfterEach void clear() { UserContext.clear(); }
    void admin(){UserContext.clear(); UserContext.setCurrentUserRole("ADMIN");UserContext.setCurrentUserId(1L);}
    void staff(long site){UserContext.setCurrentUserRole("STALL_STAFF");UserContext.setCurrentUserId(site+10);UserContext.setCurrentStallId(site);}
    long lot(String key){return db.queryForObject("SELECT id FROM trace_lot WHERE source='DEMO' AND code=?",Long.class,"D21-EGG-"+key);}
    String key(){return prefix+"-"+(++seq);}
    long number(Object value){return ((Number)value).longValue();}
    Map<String,Object> detail(long id){return read.detail(source,id,null);}
    Map<?,?> scope(long id){return (Map<?,?>)detail(id).get("scope");}
    List<?> rows(Map<?,?> map,String k){return (List<?>)map.get(k);}
    Map<?,?> first(Map<?,?> map,String k){return (Map<?,?>)rows(map,k).get(0);}
    Create prepare(Long... ids){
        var selection=List.of(ids);
        return new Create(selection,"原料核实","来货通知","演示员","核查配送记录",
                (String)read.preview(source,selection).get("digest"));
    }
    long create(Long... ids){return service.create(source,key(),prepare(ids));}
    Change action(long id,Action action,Long site,Long lot,Evidence evidence,Long notice) {
        var row=detail(id);
        return new Change(action,(int)number(row.get("version")),"单据与现场记录已查",site,lot,
                (String)row.get("digest"),evidence,"公开说明","门店服务台",notice,8,null);
    }
    void apply(long id,Action action,Long site){service.change(source,id,key(),action(id,action,site,null,null,null));}
    void submit(long id,List<Count> amounts,List<Check> checks,String img) {
        service.change(source,id,key(),action(id,SUBMIT,1L,null,new Evidence(amounts,checks,img),null));
    }
    List<Count> counts(long id) {
        return rows(scope(id),"receipts").stream().map(r->(IncidentScope.Delivery)r)
                .map(r->new Count(r.receiptId(),r.available(),r.available(),"")).toList();
    }
    List<Check> checks(long id) {
        return rows(scope(id),"runs").stream().map(r->(IncidentScope.MealRun)r)
                .filter(IncidentScope.MealRun::needsCheck).map(r->new Check(r.runId(),"核对领料单，另批供货")).toList();
    }
    void complete(long id){
        staff(1);apply(id,SIGN,1L);submit(id,counts(id),checks(id),null);
        admin();apply(id,APPROVE,1L);apply(id,CLOSE,null);
    }
    long receive(){
        source=FIELD;
        long supplier=stock.supplier(FIELD,key(),new Supplier(prefix,"试点供应商"));
        long egg=db.queryForObject("SELECT id FROM food_ingredient WHERE name='鸡蛋'",Long.class);
        return stock.receive(FIELD,key(),new Receipt(1L,supplier,egg,"BOX","运输单1",start.minusHours(3),true,Unit.枚,BigDecimal.TEN));
    }
    long lotFor(long receipt){return db.queryForObject("SELECT lot_id FROM trace_receipt WHERE id=?",Long.class,receipt);}
    Serving dish(long receipt){
        return new Serving(1L,1L,Scene.DELIVERY,Meal.配送,prefix.substring(0,14),start,start.plusHours(1),false,List.of(new Usage(receipt,BigDecimal.ONE)));
    }

    @Test void rehearsalUsesTheWorkflowAndKeepsDispositionsOnRetry() {
        var field = read.list(FIELD);
        var existing = read.list(DEMO).size();
        var pack = rehearsal.install(DEMO);
        assertEquals(7, pack.created());
        assertEquals(existing+7, read.list(DEMO).size());
        var ids = pack.ids();
        assertEquals(7, new HashSet<>(ids).size());
        assertEquals(7, read.list(DEMO).stream().map(r->r.get("rehearsalScene")).filter(Objects::nonNull).distinct().count());
        assertEquals(List.of("DRAFT","ACTIVE","ACTIVE","ACTIVE","ACTIVE","CLOSED","CANCELLED"),
                ids.stream().map(id->detail(id).get("state")).toList());
        assertEquals(3, number(scope(ids.get(0)).get("confirmed")));
        assertEquals(1, number(scope(ids.get(0)).get("pending")));
        assertEquals(2, rows(detail(ids.get(2)),"tasks").size());
        assertEquals("RETURNED", first(detail(ids.get(3)),"tasks").get("state"));
        assertEquals("SUBMITTED", first(detail(ids.get(4)),"tasks").get("state"));
        assertEquals(0, number(first(detail(ids.get(5)),"holds").get("held")));
        assertEquals(6, ids.stream().mapToInt(id->rows(detail(id),"tasks").size()).sum());
        assertEquals(4, ids.stream().mapToInt(id->rows(detail(id),"evidence").size()).sum());
        assertTrue(ids.stream().allMatch(id->rows(detail(id),"notices").isEmpty() && Boolean.FALSE.equals(detail(id).get("stale"))));
        apply(ids.get(0),CANCEL,null);
        UserContext.setCurrentUserId(333L);
        assertEquals(new IncidentRehearsal.Result(0,ids),rehearsal.install(DEMO));
        assertEquals("CANCELLED",detail(ids.get(0)).get("state"));
        assertEquals(field,read.list(FIELD));
        assertTrue(rows(trace.lot(DEMO,a),"incidents").stream().anyMatch(i->number(((Map<?,?>)i).get("id"))==ids.get(0)));
        assertThrows(IllegalArgumentException.class,()->rehearsal.install(FIELD));
        staff(1);
        assertFalse(rows(trace.lot(DEMO,a),"incidents").stream().anyMatch(i->number(((Map<?,?>)i).get("id"))==ids.get(0)));
        assertThrows(AccessDeniedException.class,()->rehearsal.install(DEMO));
        assertThrows(AccessDeniedException.class,trace::landing);
    }

    @Test @Transactional(propagation=Propagation.NOT_SUPPORTED)
    void rehearsalRollsBackTheWholePackOnMissingLastFixture() {
        var before = read.list(DEMO);
        int actions = db.queryForObject("SELECT COUNT(*) FROM incident_event",Integer.class);
        var tx = new org.springframework.transaction.support.TransactionTemplate(transactions);
        assertThrows(IllegalArgumentException.class,()->tx.executeWithoutResult(status->{
            db.update("UPDATE trace_lot SET code='missing-demo' WHERE source='DEMO' AND code='D21-6-030'");
            rehearsal.install(DEMO);
        }));
        assertEquals(before,read.list(DEMO));
        assertEquals(actions,db.queryForObject("SELECT COUNT(*) FROM incident_event",Integer.class));
    }

    @Test void mixedScopeAndDistinctSupplier() {
        var before=read.list(DEMO).size();
        var preview=read.preview(DEMO,List.of(a,b));
        var range=(Map<?,?>)preview.get("scope");
        assertEquals(3,number(range.get("confirmed")));
        assertEquals(1,number(range.get("pending")));
        var units=(Map<?,?>)((Map<?,?>)range.get("totals")).get("枚");
        assertEquals(53,number(units.get("used")));assertEquals(95,number(units.get("available")));
        assertEquals(153,number(units.get("incoming")));assertEquals(5,number(units.get("returned")));
        assertEquals(2,rows(range,"receipts").size());
        assertEquals(4,rows(range,"runs").size());
        assertFalse(range.toString().contains("D21-EGG-C"));
        assertEquals(before,read.list(DEMO).size());
        assertThrows(IllegalArgumentException.class,()->read.preview(DEMO,List.of(a),1L));
        assertThrows(IllegalArgumentException.class,()->read.preview(DEMO,List.of(a,a)));
        assertThrows(IllegalArgumentException.class,()->read.preview(DEMO,List.of(lot("E"))));
        assertThrows(IllegalArgumentException.class,()->read.preview(DEMO,List.of(lot("D"))));
        assertThrows(IllegalArgumentException.class,()->read.preview(FIELD,List.of(a)));
    }

    @Test void historicalProofUpdatesUsageOnlyOnceAndRequiresNewScope() {
        long id=create(a);
        apply(id,DISPATCH,null);
        var pending=rows(scope(id),"runs").stream().map(r->(IncidentScope.MealRun)r)
                .filter(IncidentScope.MealRun::needsCheck).findFirst().orElseThrow();
        long receipt=((IncidentScope.Delivery)rows(scope(id),"receipts").get(0)).receiptId();
        var h=new HistoryUse(pending.runId(),receipt,BigDecimal.valueOf(2));
        var data=detail(id);
        var request=new Change(RECONCILE,(int)number(data.get("version")),"领料单 H1",null,null,
                (String)data.get("digest"),null,null,null,null,null,h);
        staff(1);
        assertThrows(AccessDeniedException.class,()->service.change(DEMO,id,key(),request));
        admin();
        service.change(DEMO,id,"history-test",request);
        service.change(DEMO,id,"history-test",request);
        assertEquals(true,detail(id).get("stale"));
        assertThrows(IllegalArgumentException.class,()->apply(id,SIGN,1L));
        apply(id,REFRESH,null);
        assertEquals(0,number(scope(id).get("pending")));
        assertEquals(3,number(scope(id).get("confirmed")));
        assertEquals(48,db.queryForObject("SELECT available FROM trace_receipt WHERE id=?",Integer.class,receipt));
        assertEquals(1,number(first(detail(id),"holds").get("held")));
        assertEquals(1,number(((Map<?,?>)read.detail(DEMO,id,1).get("scope")).get("pending")));
    }

    @Test void retriesVersionsAndCancellation() {
        var body=prepare(a,b);
        long id=service.create(DEMO,"open",body);
        assertEquals(id,service.create(DEMO,"open",body));
        var dispatch=action(id,DISPATCH,null,null,null,null);
        service.change(DEMO,id,"repeat",dispatch);
        assertEquals(id,service.change(DEMO,id,"repeat",dispatch));
        assertEquals(1,rows(detail(id),"tasks").size());
        assertEquals(2,rows(detail(id),"events").size());
        assertThrows(IllegalArgumentException.class,()->service.change(DEMO,id,"old",dispatch));
        assertThrows(IllegalArgumentException.class,()->apply(id,CANCEL,null));
        assertThrows(IllegalArgumentException.class,()->apply(id,CLOSE,null));
        long draft=create(b);
        apply(draft,CANCEL,null);
        assertThrows(IllegalArgumentException.class,()->apply(draft,DISPATCH,null));
    }

    @Test void siteReceiptEvidenceAndReturnForCorrection() {
        long id=create(a,b);
        apply(id,DISPATCH,null);
        staff(2);
        assertThrows(ResourceNotFoundException.class,()->detail(id));
        assertThrows(AccessDeniedException.class,()->read.preview(DEMO,List.of(a)));
        staff(1);
        assertFalse(detail(id).containsKey("clue"));
        assertThrows(AccessDeniedException.class,()->apply(id,CLOSE,null));
        apply(id,SIGN,1L);
        assertThrows(IllegalArgumentException.class,()->submit(id,counts(id),List.of(),null));
        var wrong=new ArrayList<>(counts(id));
        wrong.set(0,new Count(wrong.get(0).receiptId(),BigDecimal.ONE,BigDecimal.ZERO,""));
        assertThrows(IllegalArgumentException.class,()->submit(id,wrong,checks(id),null));
        assertThrows(IllegalArgumentException.class,()->submit(id,counts(id),checks(id),"dGVzdA=="));
        String png="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
        submit(id,counts(id),checks(id),png);
        long proof=number(first(detail(id),"evidence").get("id"));
        assertArrayEquals(Base64.getDecoder().decode(png),read.picture(DEMO,id,proof).image());
        staff(2);
        assertThrows(ResourceNotFoundException.class,()->read.picture(DEMO,id,proof));
        admin();apply(id,RETURN,1L);
        assertEquals("RETURNED",first(detail(id),"tasks").get("state"));
        staff(1);submit(id,counts(id),checks(id),null);
        admin();apply(id,APPROVE,1L);apply(id,CLOSE,null);
        assertEquals(2,rows(detail(id),"evidence").size());
        assertEquals("CLOSED",detail(id).get("state"));
        apply(id,REOPEN,null);
        assertEquals(2,number(detail(id).get("revision")));
        assertEquals("OPEN",first(detail(id),"tasks").get("state"));
        assertEquals(2,rows(read.detail(DEMO,id,1),"evidence").size());
    }

    // This case needs independent commits: failed serving must roll back before the next scope check.
    @Test @Transactional(propagation=Propagation.NOT_SUPPORTED)
    void independentHoldsAndConsumption() {
        long r=receive(), lot=lotFor(r);
        long one=create(lot), two=create(lot);
        stock.lotState(FIELD,key(),lot,new Switch(false,"人工限制"));
        apply(one,DISPATCH,null);apply(two,DISPATCH,null);
        complete(one);complete(two);
        service.change(FIELD,one,key(),action(one,RELEASE,null,lot,null,null));
        stock.lotState(FIELD,key(),lot,new Switch(true,"手动复核"));
        assertThrows(IllegalArgumentException.class,()->stock.serve(FIELD,key(),dish(r)));
        assertEquals(0,db.queryForObject("SELECT COUNT(*) FROM trace_run WHERE pot=?",Integer.class,dish(r).pot()));
        assertThrows(IllegalArgumentException.class,()->stock.move(FIELD,key(),r,
                new Movement(BigDecimal.ONE,2L,"T",start,"调拨"),true));
        assertTrue(rows(trace.kitchen(FIELD,1),"stock").stream().noneMatch(v->number(((Map<?,?>)v).get("lotId"))==lot));
        service.change(FIELD,two,key(),action(two,RELEASE,null,lot,null,null));
        assertTrue(stock.serve(FIELD,key(),dish(r))>0);
    }

    @Test void transferAndScopeDriftDoNotDuplicateOrEraseReceipts() {
        long r=receive(), lot=lotFor(r);
        var old=prepare(lot);
        stock.move(FIELD,key(),r,new Movement(BigDecimal.ONE,2L,"T1",start,"调拨"),true);
        assertThrows(IllegalArgumentException.class,()->service.create(FIELD,key(),old));
        long id=create(lot);
        apply(id,DISPATCH,null);
        assertEquals(2,rows(detail(id),"tasks").size());
        var sum=(Map<?,?>)((Map<?,?>)scope(id).get("totals")).get("枚");
        assertEquals(10,number(sum.get("incoming")));assertEquals(10,number(sum.get("available")));
        staff(1);assertEquals(1,rows(scope(id),"receipts").size());apply(id,SIGN,1L);
        stock.move(FIELD,key(),r,new Movement(BigDecimal.ONE,null,"R1",start,"退货"),false);
        admin();
        assertEquals(true,detail(id).get("stale"));
        assertThrows(IllegalArgumentException.class,()->apply(id,CLOSE,null));
        apply(id,REFRESH,null);
        assertEquals("OPEN",first(detail(id),"tasks").get("state"));
        assertEquals("SIGNED",first(read.detail(FIELD,id,1),"tasks").get("state"));
        assertEquals(1,rows(scope(id),"returns").size());
        assertEquals(8,db.queryForObject("SELECT available FROM trace_receipt WHERE id=?",Integer.class,r));
    }

    @Test void sevenScenesReconcileOneLotAcrossStoresAndPreserveThePriorDecision() {
        var scenes=List.of(Scene.CENTRAL,Scene.COMMUNITY,Scene.DELIVERY,Scene.RESTAURANT,
                Scene.CATERING,Scene.RETAIL,Scene.CAMPUS);
        var sites=db.queryForList("""
                SELECT DISTINCT s.id FROM canteen_stall s JOIN food_dish d ON d.stall_id=s.id
                WHERE s.status=1 AND d.status=1 ORDER BY s.id LIMIT 7
                """,Long.class);
        assertEquals(scenes.size(),sites.size());
        assertEquals(1L,sites.get(0));
        long root=receive(),lot=lotFor(root);
        List<Long> runs=new ArrayList<>();
        for (int i=0;i<sites.size();i++) {
            long site=sites.get(i);
            long receipt=i==0?root:stock.move(FIELD,key(),root,
                    new Movement(BigDecimal.ONE,site,"配送-"+i,start.minusHours(1),"分店领用"),true);
            long dish=db.queryForObject("SELECT MIN(id) FROM food_dish WHERE stall_id=? AND status=1",Long.class,site);
            runs.add(stock.serve(FIELD,key(),new Serving(site,dish,scenes.get(i),Meal.配送,"跨门店-"+i,
                    start,start.plusHours(1),false,List.of(new Usage(receipt,BigDecimal.ONE)))));
        }
        long id=create(lot);
        apply(id,DISPATCH,null);
        var totals=(Map<?,?>)((Map<?,?>)scope(id).get("totals")).get("枚");
        assertEquals(10,number(totals.get("incoming")));
        assertEquals(7,number(totals.get("used")));
        assertEquals(3,number(totals.get("available")));
        assertEquals(7,rows(detail(id),"tasks").size());
        for(long site:sites) {
            staff(site);
            assertEquals(1,rows(detail(id),"tasks").size());
            assertEquals(1,rows(scope(id),"receipts").size());
            assertEquals(1,number(scope(id).get("confirmed")));
            var sign=action(id,SIGN,site,null,null,null);
            String retry=key();
            service.change(FIELD,id,retry,sign);
            service.change(FIELD,id,retry,sign);
            var evidence=new Evidence(counts(id),checks(id),null);
            service.change(FIELD,id,key(),action(id,SUBMIT,site,null,evidence,null));
            admin();
            apply(id,APPROVE,site);
        }
        assertEquals(7,rows(detail(id),"evidence").size());
        stock.revise(FIELD,key(),runs.get(1),new Correction(1,false,List.of(),"分店退回错误投料"));
        assertEquals(true,detail(id).get("stale"));
        assertThrows(IllegalArgumentException.class,()->apply(id,CLOSE,null));
        apply(id,REFRESH,null);
        assertEquals(6,number(scope(id).get("confirmed")));
        assertEquals(0,rows(detail(id),"evidence").size());
        assertEquals(7,rows(read.detail(FIELD,id,1),"evidence").size());
        assertEquals("OPEN",first(detail(id),"tasks").get("state"));
    }

    @Test void onlyPublishedFieldNoticesReachMatchingMeals() {
        long mock=create(a);
        apply(mock,DISPATCH,null);apply(mock,NOTICE,null);
        long demoNotice=number(first(detail(mock),"notices").get("id"));
        assertThrows(IllegalArgumentException.class,()->service.change(DEMO,mock,key(),action(mock,PUBLISH,null,null,null,demoNotice)));
        long r=receive();
        stock.serve(FIELD,key(),dish(r));
        long id=create(lotFor(r));
        apply(id,DISPATCH,null);apply(id,NOTICE,null);
        long notice=number(first(detail(id),"notices").get("id"));
        assertTrue(rows(publicMeal(),"notices").isEmpty());
        service.change(FIELD,id,key(),action(id,PUBLISH,null,null,null,notice));
        assertEquals(Set.of("content","contact","publishedAt"),first(publicMeal(),"notices").keySet());
        assertEquals(1,number(publicMeal().get("paused")));
        assertTrue(trace.publicSummary(1,start.toLocalDate(),Meal.早餐).stream().noneMatch(m->!rows(m,"notices").isEmpty()));
        apply(id,NOTICE,null);
        long updated=number(first(detail(id),"notices").get("id"));
        service.change(FIELD,id,key(),action(id,PUBLISH,null,null,null,updated));
        assertEquals(1,rows(publicMeal(),"notices").size());
        service.change(FIELD,id,key(),action(id,WITHDRAW,null,null,null,updated));
        assertTrue(rows(publicMeal(),"notices").isEmpty());
    }

    Map<String,Object> publicMeal(){
        return trace.publicSummary(1,start.toLocalDate(),Meal.配送).stream().filter(r->prefix.substring(0,14).equals(r.get("pot"))).findFirst().orElseThrow();
    }

    @Test @Transactional(propagation=Propagation.NOT_SUPPORTED)
    void concurrentDispatchHasOneCommitAndOneTask() throws Exception {
        long id=createAfterReceipt();
        var payload=action(id,DISPATCH,null,null,null,null);
        var barrier=new CyclicBarrier(2);
        var pool=Executors.newFixedThreadPool(2);
        try {
            Callable<Boolean> worker=()->{
                admin();
                try {
                    barrier.await(10,TimeUnit.SECONDS);
                    service.change(FIELD,id,UUID.randomUUID().toString(),payload);
                    return true;
                } catch (IllegalArgumentException conflict) {
                    assertTrue(conflict.getMessage().contains("已更新"));
                    return false;
                } finally {UserContext.clear();}
            };
            var first=pool.submit(worker);
            var second=pool.submit(worker);
            assertNotEquals(first.get(20,TimeUnit.SECONDS),second.get(20,TimeUnit.SECONDS));
            assertEquals(1,rows(detail(id),"tasks").size());
            assertEquals(2,rows(detail(id),"events").size());
        } finally {pool.shutdownNow();}
    }

    @Test @Transactional(propagation=Propagation.NOT_SUPPORTED)
    void dispatchAndServingCannotBothWinOnAnOldSnapshot() throws Exception {
        long receipt=receive(),id=create(lotFor(receipt));
        var dispatch=action(id,DISPATCH,null,null,null,null);
        var meal=dish(receipt);
        var startTogether=new CyclicBarrier(2);
        var pool=Executors.newFixedThreadPool(2);
        try {
            var first=pool.submit(()->{
                admin();
                try {
                    startTogether.await(10,TimeUnit.SECONDS);
                    service.change(FIELD,id,prefix+"-hold",dispatch);
                    return true;
                } catch (IllegalArgumentException conflict) {
                    assertTrue(conflict.getMessage().contains("范围已变化"));
                    return false;
                } finally {UserContext.clear();}
            });
            var second=pool.submit(()->{
                admin();
                try {
                    startTogether.await(10,TimeUnit.SECONDS);
                    stock.serve(FIELD,prefix+"-usage",meal);
                    return true;
                } catch (IllegalArgumentException conflict) {
                    assertTrue(conflict.getMessage().contains("暂停"));
                    return false;
                } finally {UserContext.clear();}
            });
            boolean held=first.get(20,TimeUnit.SECONDS);
            assertNotEquals(held,second.get(20,TimeUnit.SECONDS));
            assertEquals(held?10:9,db.queryForObject("SELECT available FROM trace_receipt WHERE id=?",Integer.class,receipt));
            assertEquals(held?1:0,rows(detail(id),"tasks").size());
            if (!held) {
                apply(id,REFRESH,null);
                apply(id,DISPATCH,null);
                assertEquals(1,number(scope(id).get("confirmed")));
            }
        } finally {pool.shutdownNow();}
    }

    // Synthetic ledger fixture in the disposable test transaction. Keep times informational.
    @Test void largeScopeUsesTheSameNumberOfReadsAndOneTaskPerStore() {
        long receipt=receive(),lot=lotFor(receipt);
        long run=stock.serve(FIELD,key(),dish(receipt));
        long baseline=measure(lot,1);
        String pots=prefix.substring(0,16)+"-";
        db.update("""
                INSERT INTO trace_run(source,stall_id,stall_name,scene,dish_id,dish_name,recipe,meal,pot,
                  starts_at,ends_at,complete,operator_id)
                WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<999)
                SELECT source,stall_id,stall_name,scene,dish_id,dish_name,recipe,meal,CONCAT(?,n),
                       starts_at,ends_at,complete,operator_id FROM trace_run CROSS JOIN seq WHERE id=?
                """,pots,run);
        assertEquals(999,db.update("""
                INSERT INTO trace_usage(source,run_id,receipt_id,quantity)
                SELECT source,id,?,1 FROM trace_run WHERE source='FIELD' AND pot LIKE ?
                """,receipt,pots+"%"));
        db.update("UPDATE trace_receipt SET quantity=quantity+999 WHERE id=?",receipt);
        assertEquals(baseline,measure(lot,1000));
    }

    long selects(){
        return Long.parseLong(db.queryForObject("SHOW SESSION STATUS LIKE 'Com_select'",(r,i)->r.getString(2)));
    }
    long measure(long lot,int count){
        long before=selects(),t0=System.nanoTime();
        var request=prepare(lot);
        long t1=System.nanoTime(),reads=selects()-before;
        long id=service.create(FIELD,key(),request);
        var dispatch=action(id,DISPATCH,null,null,null,null);
        long t2=System.nanoTime();
        service.change(FIELD,id,key(),dispatch);
        long t3=System.nanoTime();
        var data=detail(id);
        var range=(Map<?,?>)data.get("scope");
        var units=(Map<?,?>)((Map<?,?>)range.get("totals")).get("枚");
        assertEquals(count,number(range.get("confirmed")));
        assertEquals(count,number(units.get("used")));
        assertEquals(9,number(units.get("available")));
        assertEquals(1,rows(data,"tasks").size());
        System.out.printf("Incident sample runs=%d preview=%.1fms selects=%d dispatch=%.1fms%n",
                count,(t1-t0)/1e6,reads,(t3-t2)/1e6);
        return reads;
    }

    private long createAfterReceipt() {
        long receipt=receive();
        return create(lotFor(receipt));
    }
}
