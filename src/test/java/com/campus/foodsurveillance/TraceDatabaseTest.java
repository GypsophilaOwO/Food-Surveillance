package com.campus.foodsurveillance;

import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.controller.TraceController;
import com.campus.foodsurveillance.controller.ReadinessController;
import com.campus.foodsurveillance.exception.AccessDeniedException;
import com.campus.foodsurveillance.exception.GlobalExceptionHandler;
import com.campus.foodsurveillance.exception.ResourceNotFoundException;
import com.campus.foodsurveillance.trace.TraceCommand.*;
import com.campus.foodsurveillance.trace.TraceQueries;
import com.campus.foodsurveillance.trace.TraceService;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.RedisCallback;
import static org.mockito.Mockito.*;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.math.BigDecimal;
import java.nio.file.Path;
import java.time.LocalDateTime;
import java.util.*;
import java.util.concurrent.*;

import static com.campus.foodsurveillance.trace.TraceCommand.Ledger.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@EnabledIfEnvironmentVariable(named="FOOD_TEST_MYSQL_DIR",matches=".+")
class TraceDatabaseTest {
    @Autowired TraceService service;
    @Autowired TraceQueries read;
    @Autowired TraceController api;
    @Autowired JdbcTemplate db;
    private static final LocalDateTime ARRIVAL = LocalDateTime.now().minusDays(2).withHour(6).withNano(0);
    long egg;

    static void admin() {
        UserContext.setCurrentUserRole("ADMIN");
        UserContext.setCurrentUserId(1L);
    }

    @BeforeEach void isolated() throws Exception {
        Path expected = Path.of(System.getenv("FOOD_TEST_MYSQL_DIR")).toRealPath();
        assertTrue(expected.getParent().getFileName().toString().startsWith("food-demo-"));
        assertEquals(expected,Path.of(db.queryForObject("SELECT @@datadir",String.class)).toRealPath());
        admin();
        egg = db.queryForObject("SELECT id FROM food_ingredient WHERE name='鸡蛋'",Long.class);
    }

    @AfterEach void clear() { UserContext.clear(); }

    long supplier(String key) {
        return service.supplier(FIELD,key,new Supplier(key,"试验供应商"+key));
    }

    Receipt receipt(long supplier,String ticket,String code) {
        return new Receipt(1L,supplier,egg,code,ticket,ARRIVAL,true,Unit.枚,BigDecimal.TEN);
    }

    long lot(long id) {
        return db.queryForObject("SELECT lot_id FROM trace_receipt WHERE id=?",Long.class,id);
    }

    int left(long id) {
        return db.queryForObject("SELECT available FROM trace_receipt WHERE id=?",Integer.class,id);
    }

    Serving serve(String pot,Usage... items) {
        return new Serving(1L,1L,Scene.RESTAURANT,Meal.午餐,pot,ARRIVAL.plusHours(5),ARRIVAL.plusHours(6),false,List.of(items));
    }

    @Test void demoIsSeparateAndBidirectional() {
        assertEquals(2L,read.lots(DEMO,null,"EG-1215-A","all",1).get("total"));
        assertEquals(528L,read.stats(DEMO,null).get("lots"));
        assertEquals(2020L,read.runs(DEMO,null,"",null,null,false,1).get("total"));
        assertFalse(read.options(DEMO).isEmpty());
        assertFalse(((List<?>)read.kitchen(DEMO,1).get("stock")).isEmpty());
        long id = db.queryForObject("SELECT id FROM trace_lot WHERE source='DEMO' AND code='D21-EGG-A'",Long.class);
        var detail = read.lot(DEMO,id);
        var hits = (List<?>)detail.get("hits");
        assertEquals(2,hits.size());
        assertEquals(25,hits.stream().mapToInt(h->((Number)((Map<?,?>)h).get("used")).intValue()).sum());
        assertFalse(((List<?>)detail.get("pending")).isEmpty());
        var run = read.run(DEMO,((Number)((Map<?,?>)hits.get(0)).get("runId")).longValue());
        assertEquals("D21-EGG-2",run.get("pot"));
        assertEquals(2,((List<?>)run.get("items")).stream().filter(x->"鸡蛋".equals(((Map<?,?>)x).get("ingredient"))).count());
        assertThrows(ResourceNotFoundException.class,()->read.lot(FIELD,id));
        assertThrows(IllegalArgumentException.class,()->service.linkReview(DEMO,"link",1,new Review(1L,"演示")));
        assertTrue(read.publicSummary(1,ARRIVAL.toLocalDate().plusDays(1),Meal.午餐).isEmpty());
        UserContext.setCurrentUserRole("STUDENT");
        assertEquals(403,api.options(DEMO).getCode());
        assertEquals(200,api.summary(1,ARRIVAL.toLocalDate(),Meal.午餐).getCode());
    }

    @Test void httpContractAndIncompleteRun() throws Exception {
        var mvc = MockMvcBuilders.standaloneSetup(api).setControllerAdvice(new GlobalExceptionHandler()).build();
        mvc.perform(get("/trace/DEMO/lots").param("q","D21-EGG-A"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.rows[0].ingredient").value("鸡蛋"))
                .andExpect(jsonPath("$.data.rows[0].externalCode").value("EG-1215-A"));
        mvc.perform(get("/trace/FIELD/runs").param("scene","INVALID")).andExpect(status().isBadRequest());
        mvc.perform(post("/trace/FIELD/runs").contentType(MediaType.APPLICATION_JSON)
                .header("Idempotency-Key","invalid").content("{}")).andExpect(status().isBadRequest());
        mvc.perform(post("/trace/FIELD/runs").contentType(MediaType.APPLICATION_JSON)
                .header("Idempotency-Key","pending-without-usage").content("""
                    {"dishId":1,"stallId":1,"pot":"待确认","meal":"午餐","scene":"DELIVERY",
                     "startsAt":"2025-05-01T11:00","endsAt":"2025-05-01T12:00","items":[],"complete":false}
                    """)).andExpect(status().isOk()).andExpect(jsonPath("$.code").value(200));
        mvc.perform(get("/trace/FIELD/runs").param("pending","true").param("day","2025-05-01")
                .param("scene","DELIVERY")).andExpect(jsonPath("$.data.total").value(1));
    }

    @Test void localModelEvidenceIsPerSceneAndNotSharedWithDemo() {
        var start = ARRIVAL.plusHours(4);
        long run = service.serve(FIELD,"evidence",new Serving(1L,1L,Scene.COMMUNITY,Meal.午餐,"local",
                start,start.plusHours(1),false,List.of()));
        db.update("""
                INSERT INTO hazard_inspection_log(dish_id,stall_id,inspection_source,inspection_evidence,ml_confidence,create_time)
                VALUES(1,1,'ON_SITE','{"model":"LocalTest"}',0.92,?)
                """,start);
        long id = db.queryForObject("SELECT MAX(id) FROM hazard_inspection_log",Long.class);
        db.update("""
                INSERT INTO ai_review_feedback(inspection_id,ai_predicted_level,human_verdict,corrected_level)
                VALUES(?,'LOW_RISK','FALSE_NEGATIVE','HIGH_HAZARD')
                """,id);
        service.linkReview(FIELD,"review-link",run,new Review(id,"同一门店记录"));
        var rows = (List<?>)read.stats(FIELD,1L).get("scenes");
        var community = (Map<?,?>)rows.stream().filter(o->"COMMUNITY".equals(((Map<?,?>)o).get("scene"))).findFirst().orElseThrow();
        assertEquals(1L,community.get("reviewed"));
        assertEquals(1,((Number)community.get("falseNegative")).intValue());
        assertTrue(((List<?>)read.stats(DEMO,null).get("scenes")).stream()
                .allMatch(o->(Long)((Map<?,?>)o).get("reviewed")==0L));
        service.linkReview(FIELD,"unlink",run,new Review(null,"取消关联"));
        db.update("DELETE FROM ai_review_feedback WHERE inspection_id=?",id);
        db.update("DELETE FROM hazard_inspection_log WHERE id=?",id);
    }

    @Test void ledgerValidationAuditAndRetry() {
        int notices = db.queryForObject("SELECT COUNT(*) FROM early_warning_bulletin",Integer.class);
        double score = db.queryForObject("SELECT hygiene_score FROM canteen_stall WHERE id=1",Double.class);
        long p = supplier("review");
        var dto = receipt(p,"demo1",null);
        long r = service.receive(FIELD,"r1",dto);
        assertEquals(r,service.receive(FIELD,"r1",dto));
        assertThrows(IllegalArgumentException.class,()->service.receive(FIELD,"r1",receipt(p,"change","diff")));
        Usage item = new Usage(r,BigDecimal.valueOf(3));
        assertThrows(IllegalArgumentException.class,()->service.serve(FIELD,"use",serve("p1",item)));
        service.confirm(FIELD,"confirm",lot(r),new Confirm("A","核对包装"));
        long r2 = service.receive(FIELD,"r2",receipt(p,"demo2","A"));
        assertEquals(lot(r),lot(r2));
        var body = serve("p1",item,new Usage(r2,BigDecimal.ONE));
        long run = service.serve(FIELD,"use",body);
        assertEquals(run,service.serve(FIELD,"use",body));
        assertEquals(1,((List<?>)read.lot(FIELD,lot(r)).get("hits")).size());
        assertEquals(7,left(r));
        assertThrows(IllegalArgumentException.class,()->service.revise(FIELD,"bad",run,new Correction(1,true,List.of(item),"缺料")));
        assertEquals(9,left(r2));
        service.lotState(FIELD,"pause",lot(r),new Switch(false,"待查"));
        assertThrows(IllegalArgumentException.class,()->service.serve(FIELD,"use2",serve("p2",item)));
        service.revise(FIELD,"fix",run,new Correction(1,false,List.of(item),"冲回"));
        assertEquals(10,left(r2));
        assertThrows(IllegalArgumentException.class,()->service.revise(FIELD,"stale",run,new Correction(1,false,List.of(),"版本过期")));
        assertEquals(2,((List<?>)read.run(FIELD,run).get("history")).size());
        service.lotState(FIELD,"resume",lot(r),new Switch(true,"已核实"));
        service.serve(FIELD,"use2",serve("p2",item));
        assertEquals(4,left(r));
        service.supplierState(FIELD,"stop",p,new Switch(false,"停用"));
        assertThrows(ResourceNotFoundException.class,()->service.receive(FIELD,"new",receipt(p,"demo3","B")));
        assertFalse(read.publicSummary(1,ARRIVAL.toLocalDate(),Meal.午餐).isEmpty());
        var published = read.publicSummary(1,ARRIVAL.toLocalDate(),Meal.午餐).get(0);
        assertTrue(Collections.disjoint(Set.of("operatorId","ticket","history","supplier","quantity"),published.keySet()));
        assertEquals(notices,db.queryForObject("SELECT COUNT(*) FROM early_warning_bulletin",Integer.class));
        assertEquals(score,db.queryForObject("SELECT hygiene_score FROM canteen_stall WHERE id=1",Double.class));
    }

    @Test void pageTotalMatchesEmptyLastAndOutOfRangePages() {
        var full=read.lots(DEMO,null,"","all",44);
        assertEquals(528L,full.get("total"));
        var rows=(List<?>)full.get("rows");
        assertEquals(12,rows.size());
        assertFalse(((Map<?,?>)rows.get(0)).containsKey("pageTotal"));
        var missing=read.lots(DEMO,null,"","all",45);
        assertEquals(528L,missing.get("total"));
        assertEquals(List.of(),missing.get("rows"));
        assertEquals(0L,read.lots(DEMO,null,"no-match-demo-221","all",1).get("total"));
        var last=read.runs(DEMO,null,"",null,null,false,169);
        assertEquals(2020L,last.get("total"));
        assertEquals(4,((List<?>)last.get("rows")).size());
    }

    @Test void consumerSummaryDoesNotTruncateLongIngredientNames() {
        long p=supplier("wide-summary");
        var items=new ArrayList<Usage>();
        var names=new HashSet<String>();
        for(int i=0;i<7;i++){
            String name="模拟原料"+i+"长".repeat(70);
            names.add(name);
            db.update("INSERT INTO food_ingredient(name,category) VALUES(?,?)",name,"测试");
            long id=db.queryForObject("SELECT id FROM food_ingredient WHERE name=?",Long.class,name);
            long receipt=service.receive(FIELD,"wide-in-"+i,
                    new Receipt(1L,p,id,"wide-"+i,"ticket-"+i,ARRIVAL,true,Unit.克,BigDecimal.TEN));
            items.add(new Usage(receipt,BigDecimal.ONE));
        }
        service.serve(FIELD,"wide-pot",serve("wide",items.toArray(Usage[]::new)));
        var summary=read.publicSummary(1,ARRIVAL.toLocalDate(),Meal.午餐).stream()
                .filter(row->"wide".equals(row.get("pot"))).findFirst().orElseThrow();
        assertEquals(names,new HashSet<>(Arrays.asList(summary.get("ingredients").toString().split("、"))));
    }

    @Test void duplicateReturnAfterConfirmationCannotReduceStockTwice() {
        long supplier = supplier("refund");
        long original = service.receive(FIELD,"refund-known",receipt(supplier,"first","lot-42"));
        long later = service.receive(FIELD,"refund-pending",receipt(supplier,"later",null));
        var first = new Movement(BigDecimal.valueOf(3),null," R-01 ",ARRIVAL.plusHours(1),"退回");
        service.move(FIELD,"return-1",later,first,false);
        assertEquals(later,service.move(FIELD,"return-1",later,first,false));
        service.confirm(FIELD,"refund-confirm",lot(later),new Confirm("lot-42","同批到货"));
        assertEquals(lot(original),lot(later));
        var repeat = new Movement(BigDecimal.valueOf(3),null,"R-01",ARRIVAL.plusHours(1),"另一终端重录");
        assertThrows(IllegalArgumentException.class,()->service.move(FIELD,"return-2",later,repeat,false));
        assertEquals(7,left(later));
        assertEquals(0,db.queryForObject("SELECT COUNT(*) FROM trace_event WHERE request_id='return-2'",Integer.class));
        service.move(FIELD,"return-3",original,repeat,false);
        assertEquals(7,left(original));
    }

    @Test void concurrentReturnOnSameVoucherHasOneEffect() throws Exception {
        long r=service.receive(FIELD,"return-in",receipt(supplier("return-race"),"in","K"));
        var dto=new Movement(BigDecimal.valueOf(4),null,"T1",ARRIVAL.plusHours(1),"原路退回");
        var pool=Executors.newFixedThreadPool(2);
        var start=new CyclicBarrier(2);
        try {
            List<Future<Boolean>> results=new ArrayList<>();
            for (long actor : new long[]{1,2}) results.add(pool.submit(()->{
                admin();
                UserContext.setCurrentUserId(actor);
                try {
                    start.await(10,TimeUnit.SECONDS);
                    service.move(FIELD,"return-race-"+actor,r,dto,false);
                    return true;
                } catch (IllegalArgumentException e) {
                    assertTrue(e.getMessage().contains("退货凭证"));
                    return false;
                } finally { UserContext.clear(); }
            }));
            assertNotEquals(results.get(0).get(15,TimeUnit.SECONDS),results.get(1).get(15,TimeUnit.SECONDS));
            assertEquals(6,left(r));
        } finally { pool.shutdownNow(); }
    }

    @Test void readinessIncludesTheActualUsageTableAndRedis() {
        var redis=mock(StringRedisTemplate.class);
        when(redis.execute(org.mockito.ArgumentMatchers.<RedisCallback<String>>any())).thenReturn("PONG");
        var health=new ReadinessController(db,redis);
        assertEquals(200,health.ready().getStatusCode().value());
        // @BeforeEach verifies that this is the disposable food-demo-* database.
        db.execute("RENAME TABLE trace_usage TO trace_usage_maintenance");
        try { assertEquals(503,health.ready().getStatusCode().value()); }
        finally { db.execute("RENAME TABLE trace_usage_maintenance TO trace_usage"); }
        assertEquals(200,health.ready().getStatusCode().value());
        db.execute("RENAME TABLE inspection_review_receipt TO review_receipt_maintenance");
        try { assertEquals(503,health.ready().getStatusCode().value()); }
        finally { db.execute("RENAME TABLE review_receipt_maintenance TO inspection_review_receipt"); }
        assertEquals(200,health.ready().getStatusCode().value());
        db.execute("RENAME TABLE user_health_member TO member_maintenance");
        try { assertEquals(503,health.ready().getStatusCode().value()); }
        finally { db.execute("RENAME TABLE member_maintenance TO user_health_member"); }
        assertEquals(200,health.ready().getStatusCode().value());
        reset(redis);
        assertEquals(503,health.ready().getStatusCode().value());
    }

    @Test void transferIsNotUsageAndStaffIsScoped() {
        long p = supplier("store");
        long r = service.receive(FIELD,"store1",receipt(p,"t1","B"));
        var movement = new Movement(BigDecimal.valueOf(4),2L,"transfer-ticket",ARRIVAL.plusHours(1),"中央厨房分发");
        long target = service.move(FIELD,"transfer",r,movement,true);
        assertEquals(6,left(r));
        assertEquals(4,left(target));
        assertEquals(0,((List<?>)read.lot(FIELD,lot(r)).get("hits")).size());
        service.move(FIELD,"back",r,new Movement(BigDecimal.ONE,null,"return-ticket",ARRIVAL.plusHours(2),"退货"),false);
        assertEquals(5,left(r));
        UserContext.setCurrentUserRole("STALL_STAFF");
        UserContext.setCurrentStallId(1L);
        assertEquals(1,((List<?>)read.lot(FIELD,lot(r)).get("receipts")).size());
        assertThrows(AccessDeniedException.class,()->read.kitchen(FIELD,2));
        assertThrows(AccessDeniedException.class,()->service.serve(FIELD,"steal",serve("p3",new Usage(target,BigDecimal.ONE))));
        assertThrows(AccessDeniedException.class,()->service.lotState(FIELD,"x",lot(r),new Switch(false,"无权限")));
        assertThrows(IllegalArgumentException.class,()->service.serve(DEMO,"mix",serve("p3",new Usage(r,BigDecimal.ONE))));
    }

    @Test void missingPackagingOnSecondDeliveryCanJoinTheOriginalLot() {
        long p = supplier("delayed");
        long first = service.receive(FIELD,"delivery-1",receipt(p,"D-A","BOX-42"));
        long second = service.receive(FIELD,"delivery-2",receipt(p,"D-B",null));
        long previous = lot(second);
        String oldCode = db.queryForObject("SELECT code FROM trace_lot WHERE id=?",String.class,previous);
        assertThrows(IllegalArgumentException.class,()->service.receive(FIELD,"duplicated",receipt(p,"D-B",null)));
        assertEquals(lot(first),service.confirm(FIELD,"resolve",previous,new Confirm("BOX-42","同批次分车送到")));
        assertEquals(lot(first),lot(second));
        assertEquals(2,((List<?>)read.lot(FIELD,lot(first)).get("receipts")).size());
        assertEquals(3,((List<?>)read.lot(FIELD,lot(first)).get("history")).size());
        assertEquals(1L,read.lots(FIELD,null,oldCode,"all",1).get("total"));
        assertEquals(10,left(second));
    }

    @Test void receiptImportIsAtomicAndRetryableBySourceRow() {
        long p = supplier("import-test");
        var first = new ImportLine("erp-1",receipt(p,"invoice-1","first"));
        var wrong = new ImportLine("erp-2",new Receipt(1L,p,egg,"second","invoice-2",ARRIVAL,true,Unit.枚,new BigDecimal("1.5")));
        var invalid = new ImportBatch(FIELD,List.of(first,wrong));
        assertThrows(IllegalArgumentException.class,()->service.importReceipts(FIELD,"upload1",invalid));
        assertEquals(0,db.queryForObject("SELECT COUNT(*) FROM trace_lot WHERE supplier_id=?",Integer.class,p));
        var valid = new ImportBatch(FIELD,List.of(first,new ImportLine("erp-2",receipt(p,"invoice-2","second"))));
        assertEquals(2,service.importReceipts(FIELD,"upload1",valid));
        assertEquals(2,service.importReceipts(FIELD,"upload2",valid));
        assertEquals(2,db.queryForObject("SELECT COUNT(*) FROM trace_lot WHERE supplier_id=?",Integer.class,p));
        assertThrows(IllegalArgumentException.class,()->service.importReceipts(DEMO,"upload1",valid));
    }

    @Test void completeUsesSnapshotAndIgnoresLaterDishEdits() {
        long p = supplier("archive");
        List<Usage> items = new ArrayList<>();
        for (Long ingredient : db.queryForList("SELECT ingredient_id FROM dish_ingredient_relation WHERE dish_id=1",Long.class)) {
            String key = "archive-in-"+ingredient;
            long r = service.receive(FIELD,key,new Receipt(1L,p,ingredient,"archive-batch",key,ARRIVAL,true,
                    ingredient==egg?Unit.枚:Unit.克,BigDecimal.TEN));
            items.add(new Usage(r,BigDecimal.ONE));
        }
        var start = ARRIVAL.plusHours(4);
        long run = service.serve(FIELD,"archive-pot",new Serving(1L,1L,Scene.DELIVERY,Meal.午餐,"archive",
                start,start.plusHours(1),true,items));
        String name = (String)read.run(FIELD,run).get("dishName");
        String snapshot = (String)read.run(FIELD,run).get("recipe");
        long relation = db.queryForObject("SELECT MIN(id) FROM dish_ingredient_relation WHERE dish_id=1",Long.class);
        String prop = db.queryForObject("SELECT proportion FROM dish_ingredient_relation WHERE id=?",String.class,relation);
        try {
            db.update("UPDATE food_dish SET dish_name='临时更名' WHERE id=1");
            db.update("UPDATE dish_ingredient_relation SET proportion='修订' WHERE id=?",relation);
            assertEquals(name,read.run(FIELD,run).get("dishName"));
            assertEquals(snapshot,read.run(FIELD,run).get("recipe"));
        } finally {
            db.update("UPDATE food_dish SET dish_name=? WHERE id=1",name);
            db.update("UPDATE dish_ingredient_relation SET proportion=? WHERE id=?",prop,relation);
        }
    }

    @RepeatedTest(8) void concurrencyCannotOverdraw(RepetitionInfo info) throws Exception {
        String suffix = String.valueOf(info.getCurrentRepetition());
        long r = service.receive(FIELD,"race-in"+suffix,receipt(supplier("race"+suffix),"ticket","C"));
        var pool = Executors.newFixedThreadPool(2);
        CountDownLatch gate = new CountDownLatch(1);
        try {
            List<Future<Integer>> results = new ArrayList<>();
            for (String key : List.of("one"+suffix,"two"+suffix)) {
                results.add(pool.submit(()-> {
                    admin();
                    try {
                        gate.await();
                        service.serve(FIELD,key,serve(key,new Usage(r,BigDecimal.valueOf(8))));
                        return 1;
                    } catch (IllegalArgumentException e) {
                        assertTrue(e.getMessage().contains("余量不足"));
                        return 0;
                    } finally { UserContext.clear(); }
                }));
            }
            gate.countDown();
            assertEquals(1,results.get(0).get(15,TimeUnit.SECONDS)+results.get(1).get(15,TimeUnit.SECONDS));
            assertEquals(2,left(r));
        } finally {
            pool.shutdownNow();
        }
    }
}
