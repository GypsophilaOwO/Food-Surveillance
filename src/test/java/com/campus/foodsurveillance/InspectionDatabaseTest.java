package com.campus.foodsurveillance;

import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.controller.AiGovernanceController;
import com.campus.foodsurveillance.controller.InspectionEvidenceController;
import com.campus.foodsurveillance.service.impl.InspectionEvidenceService;
import com.campus.foodsurveillance.controller.MlInspectionController;
import com.campus.foodsurveillance.controller.PersonalWarningController;
import com.campus.foodsurveillance.exception.GlobalExceptionHandler;
import com.campus.foodsurveillance.exception.ReviewConflictException;
import com.campus.foodsurveillance.service.PersonalWarningService;
import com.campus.foodsurveillance.dto.AiReviewSubmitDTO;
import com.campus.foodsurveillance.dto.BatchRiskScanDTO;
import com.campus.foodsurveillance.dto.DishCheckDTO;
import com.campus.foodsurveillance.dto.StallInspectionWorkOrderDTO;
import com.campus.foodsurveillance.ml.MlInferenceEngine;
import com.campus.foodsurveillance.service.AiGovernanceService;
import com.campus.foodsurveillance.service.MlInspectionService;
import com.campus.foodsurveillance.trace.TraceCommand.*;
import com.campus.foodsurveillance.trace.TraceQueries;
import com.campus.foodsurveillance.trace.TraceService;
import com.campus.foodsurveillance.trace.IncidentCommand.*;
import com.campus.foodsurveillance.trace.IncidentQueries;
import com.campus.foodsurveillance.trace.IncidentScope;
import com.campus.foodsurveillance.trace.IncidentService;
import com.campus.foodsurveillance.vo.DishSafetyReportVO;
import com.campus.foodsurveillance.vo.MlPredictionResultVO;
import com.campus.foodsurveillance.vo.InspectionAdvice;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.math.BigDecimal;
import java.nio.file.Path;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** 由 scripts/test_demo_import.py 创建一次性 MySQL。只替换推理输出，保留真实事务和事件监听。 */
@SpringBootTest
@EnabledIfEnvironmentVariable(named = "FOOD_TEST_MYSQL_DIR", matches = ".+")
class InspectionDatabaseTest {
    @Autowired JdbcTemplate db;
    @Autowired com.campus.foodsurveillance.util.RedisUtil analyticsCache;
    @Autowired org.apache.ibatis.session.SqlSession sqlSession;
    @Autowired MlInspectionService inspections;
    @Autowired AiGovernanceService governance;
    @Autowired InspectionEvidenceService evidence;
    @Autowired PersonalWarningService warnings;
    @Autowired TraceService trace;
    @Autowired TraceQueries traceQueries;
    @Autowired IncidentQueries incidents;
    @Autowired IncidentService cases;
    @MockitoBean MlInferenceEngine engine;
    private MockMvc api;

    @BeforeEach
    void onlyRunOnDisposableInstance() throws Exception {
        Path expected = Path.of(System.getenv("FOOD_TEST_MYSQL_DIR")).toRealPath();
        assertTrue(expected.getParent().getFileName().toString().startsWith("food-demo-"));
        assertEquals(expected, Path.of(db.queryForObject("SELECT @@datadir", String.class)).toRealPath());
        UserContext.setCurrentUserRole("ADMIN");
        UserContext.setCurrentUserId(1L);
        api = MockMvcBuilders.standaloneSetup(new MlInspectionController(inspections),
                        new InspectionEvidenceController(evidence),
                        new AiGovernanceController(governance), new PersonalWarningController(warnings))
                .setControllerAdvice(new GlobalExceptionHandler()).build();
        when(engine.predictDish(any(), any(), any(), any(), anyBoolean(), any(), any(), any(), any()))
                .thenAnswer(invocation -> prediction("HIGH_HAZARD", 91, 0.96));
    }

    @AfterEach void clear() { UserContext.clear(); }

    private static MlPredictionResultVO prediction(String level, double risk, Double confidence) {
        return MlPredictionResultVO.builder().predictedLevel(level).riskScore(risk).confidence(confidence)
                .needsHumanReview(false).modelArchitecture(confidence == null ? "InspectionRuleFallback" : "Test").build();
    }

    private static DishCheckDTO input(String requestId, double temp) {
        var request = new DishCheckDTO();
        request.setDishId(1L);
        request.setRequestId(requestId);
        request.setCurrentEnvTemp(temp);
        request.setCurrentStorageHours(2.0);
        return request;
    }

    private double score() {
        return db.queryForObject("SELECT hygiene_score FROM canteen_stall WHERE id=1", Double.class);
    }

    private int bulletins() {
        return db.queryForObject("SELECT COUNT(*) FROM early_warning_bulletin WHERE publisher='食安巡检系统' AND status=1", Integer.class);
    }

    private int count() {
        return db.queryForObject("SELECT COUNT(*) FROM hazard_inspection_log", Integer.class);
    }

    private AiReviewSubmitDTO openReview(long id) {
        var review = new AiReviewSubmitDTO();
        review.setInspectionId(id);
        review.setExpectedVersion(evidence.read(id).reviewVersion());
        review.setRequestId(java.util.UUID.randomUUID().toString());
        return review;
    }

    private void assertDemoReviewDenied(long id) {
        // 演示记录不提供版本。直接调用写入逻辑也必须独立拒绝。
        var op = new AiReviewSubmitDTO();
        op.setInspectionId(id);
        op.setRequestId("demo-denied");
        op.setExpectedVersion("a".repeat(64));
        op.setCorrectedLevel("SAFE");
        op.setHumanVerdict("ACCURATE");
        var error = assertThrows(IllegalArgumentException.class, () -> governance.submitReviewFeedback(op));
        assertTrue(error.getMessage().contains("演示记录"));
    }

    private void revise(long id, String verdict, String corrected) {
        var review = openReview(id);
        review.setHumanVerdict(verdict);
        review.setCorrectedLevel(corrected);
        review.setReviewNote("复核记录 " + corrected);
        review.setSyncWorkOrder(true);
        governance.submitReviewFeedback(review);
    }

    private void fixed(String level, double value, Double confidence) {
        when(engine.predictDish(any(), any(), any(), any(), anyBoolean(), any(), any(), any(), any()))
                .thenAnswer(i -> prediction(level, value, confidence));
    }

    private void assertDisposition(long id, String status, String level, double expectedScore, int notices) {
        var row = inspections.getById(id);
        assertEquals(status, row.getInspectionStatus());
        assertEquals(level, row.getMlPredictedLevel());
        assertEquals(level, db.queryForObject("SELECT corrected_level FROM ai_review_feedback WHERE inspection_id=?", String.class, id));
        assertEquals(expectedScore, score());
        assertEquals(notices, bulletins());
    }

    @Test
    void restoreHighAfterDismissalAndReconfirm() {
        double start = score();
        int before = bulletins();
        long id = inspections.inspectAndLog(input("reverse-high", 18.0)).getInspectionId();
        revise(id, "FALSE_POSITIVE", "SAFE");
        assertDisposition(id, "DISMISSED", "SAFE", start, before);
        for (int i = 0; i < 2; i++) {
            revise(id, "ACCURATE", "HIGH_HAZARD");
            assertDisposition(id, "PENDING", "HIGH_HAZARD", start - 3, before + 1);
        }
        assertEquals(3, db.queryForObject("SELECT COUNT(*) FROM inspection_review_history WHERE inspection_id=?", Integer.class, id));
        assertEquals("HIGH_HAZARD", db.queryForObject("SELECT ai_predicted_level FROM ai_review_feedback WHERE inspection_id=?", String.class, id));
    }

    @Test
    void restoreSafeAfterReviewEscalationAndReconfirm() {
        double start = score();
        int before = bulletins();
        fixed("SAFE", 8.7, 0.60);
        long id = inspections.inspectAndLog(input("reverse-safe", 19.0)).getInspectionId();
        revise(id, "FALSE_NEGATIVE", "HIGH_HAZARD");
        assertDisposition(id, "PENDING", "HIGH_HAZARD", start - 3, before + 1);
        for (int i = 0; i < 2; i++) {
            revise(id, "ACCURATE", "SAFE");
            assertDisposition(id, "DISMISSED", "SAFE", start, before);
        }
    }

    @Test
    void aliasReplayReturnsOriginalReportAfterWindowAndModelChange() {
        int before = count(), alerts = bulletins();
        double start = score();
        var first = inspections.inspectAndLog(input("first-click", 24.5));
        var retry = input("second-click", 24.5);
        var alias = inspections.inspectAndLog(retry);
        assertEquals(first.getInspectionId(), alias.getInspectionId());
        db.update("UPDATE hazard_inspection_log SET create_time=NOW() - INTERVAL 6 MINUTE WHERE id=?", first.getInspectionId());
        fixed("SAFE", 8.7, 0.99);
        for (var key : List.of("second-click", "first-click")) {
            var replay = inspections.inspectAndLog(input(key, 24.5));
            assertEquals(first.getInspectionId(), replay.getInspectionId());
            assertTrue(replay.getDeduplicated());
            assertEquals("HIGH_HAZARD", replay.getMlPrediction().getPredictedLevel());
            assertEquals(91, replay.getMlPrediction().getRiskScore());
            assertEquals(first.getOverallSuggestion(), replay.getOverallSuggestion());
            assertThrows(IllegalArgumentException.class, () -> inspections.inspectAndLog(input(key, 24.0)));
        }
        assertEquals(before + 1, count());
        assertEquals(start - 3, score());
        assertEquals(alerts + 1, bulletins());
    }

    @Test
    void sameEvidenceAcrossDishAndBatchChargedOnceAndRecipeChangesPreserved() {
        double start = score();
        int notices = bulletins();
        var dish = inspections.inspectAndLog(input("identical-single", 26.0));
        var batch = new BatchRiskScanDTO();
        batch.setStallId(1L);
        batch.setMaxDishes(1);
        batch.setAutoCreateWorkOrders(true);
        batch.setStorageHours(2.0);
        batch.setEnvTemp(26.0);
        batch.setRequestId("identical-batch");
        for (int i = 0; i < 2; i++) {
            var result = governance.runScenarioBatchScan(batch);
            var item = (java.util.Map<?, ?>) ((List<?>) result.get("items")).get(0);
            assertEquals(dish.getInspectionId(), item.get("inspectionId"));
            assertEquals(true, item.get("deduplicated"));
            assertEquals("HIGH_HAZARD", item.get("predictedLevel"));
            assertEquals(0, result.get("createdWorkOrders"));
            fixed("SAFE", 8.7, 0.99);
        }
        assertEquals(start - 3, score());
        assertEquals(notices + 1, bulletins());
        fixed("HIGH_HAZARD", 91, 0.96);
        String method = db.queryForObject("SELECT cooking_method FROM food_dish WHERE id=1", String.class);
        try {
            db.update("UPDATE food_dish SET cooking_method='工艺变更' WHERE id=1");
            var changed = inspections.inspectAndLog(input("new-method", 26.0));
            assertNotEquals(dish.getInspectionId(), changed.getInspectionId());
            db.update("UPDATE dish_ingredient_relation SET dosage_mg=dosage_mg+1 WHERE dish_id=1");
            try {
                var recipe = inspections.inspectAndLog(input("new-ingredients", 26.0));
                assertNotEquals(changed.getInspectionId(), recipe.getInspectionId());
            } finally {
                db.update("UPDATE dish_ingredient_relation SET dosage_mg=dosage_mg-1 WHERE dish_id=1");
            }
        } finally {
            db.update("UPDATE food_dish SET cooking_method=? WHERE id=1", method);
        }
    }

    @Test
    void floorOnlyRefundsWhatWasActuallyDebited() {
        double original = score();
        int notices = bulletins();
        try {
            for (double start : new double[]{60.0, 61.0, 87.0, 100.0}) {
                db.update("UPDATE canteen_stall SET hygiene_score=? WHERE id=1", start);
                long id = inspections.inspectAndLog(input("boundary-" + start, start / 5)).getInspectionId();
                assertEquals(Math.max(60, start - 3), score());
                revise(id, "FALSE_POSITIVE", "MEDIUM_RISK");
                assertEquals(Math.max(60, start - 1.5), score());
                revise(id, "FALSE_POSITIVE", "SAFE");
                assertDisposition(id, "DISMISSED", "SAFE", start, notices);
                revise(id, "FALSE_POSITIVE", "SAFE");
                assertEquals(start, score());
            }
        } finally {
            db.update("UPDATE canteen_stall SET hygiene_score=?,safety_grade='A' WHERE id=1", original);
        }
    }

    @Test
    void legacyDemoTemplatesAreReadOnlyButOrdinaryUntaggedLogsRemain() {
        long realBefore = ((Number) inspections.getOverviewStats().get("totalInspections")).longValue();
        int existing = ((Number) inspections.getStallInspectionProfile(1L).get("prevInspections")).intValue();
        String template = "[CN中餐巡检] 复核通过：【测试菜品】明厨亮灶与索证索票合格";
        String ordinary = "[CN中餐巡检] 复核通过：【测试菜品】实际现场新记录";
        String insert = "INSERT INTO hazard_inspection_log (stall_id,dish_id,inspection_source,rectification_remark,inspection_status) "
                + "VALUES (1,1,?,?,'PENDING')";
        db.update(insert, null, template);
        db.update(insert, null, ordinary);
        db.update(insert, "FIELD", template);
        try {
            var id = db.queryForObject("SELECT id FROM hazard_inspection_log WHERE inspection_source IS NULL AND rectification_remark=?",
                    Long.class, template);
            assertEquals(realBefore + 2, ((Number) inspections.getOverviewStats().get("totalInspections")).longValue());
            assertEquals(existing + 2, ((Number) inspections.getStallInspectionProfile(1L).get("prevInspections")).intValue());
            assertEquals(2401, inspections.listInspectionDetailsPage(1, 8, null, "DEMO", null, null, null).getTotal());
            assertThrows(IllegalArgumentException.class, () -> inspections.updateRectification(id, "RECTIFIED", "模拟单"));
            assertDemoReviewDenied(id);
        } finally {
            db.update("DELETE FROM hazard_inspection_log WHERE rectification_remark IN (?,?)", template, ordinary);
        }
    }

    @Test
    void cannotIssueRefundForLegacyLogWithoutDebit() {
        db.update("INSERT INTO hazard_inspection_log(dish_id,stall_id,inspection_status,ml_predicted_level,rectification_remark)"
                + " VALUES(1,1,'PENDING','HIGH_HAZARD','no-debit-evidence')");
        long id = db.queryForObject("SELECT id FROM hazard_inspection_log WHERE rectification_remark='no-debit-evidence'", Long.class);
        double before = score();
        inspections.updateRectification(id, "DISMISSED", "核实历史工单");
        assertEquals(before, score());
    }

    @Test
    void originallyRejectedWorkOrderRestoresOnlyItsOwnScore() {
        var original = score();
        int notices = bulletins();
        long id = inspections.inspectAndLog(input("rejected-first", 16)).getInspectionId();
        inspections.updateRectification(id, "REJECTED", "材料不足");
        inspections.updateRectification(id, "REJECTED", "重复提交");
        long separate = inspections.inspectAndLog(input("separate-order", 17)).getInspectionId();
        assertEquals(original - 7, score());
        revise(id, "FALSE_POSITIVE", "SAFE");
        assertDisposition(id, "DISMISSED", "SAFE", original - 3, notices + 1);
        inspections.updateRectification(separate, "DISMISSED", "豁免");
        assertEquals(original, score());
        assertEquals(notices, bulletins());
    }

    @Test
    void demoOverviewMatchesReadOnlyLedgerByDomainAndStatus() throws Exception {
        long domains = 0;
        for (String domain : List.of("ALL", "CN", "US")) {
            var result = governance.getBusinessAnalytics(domain);
            var demo = (Map<?, ?>) result.get("demoInspections");
            assertEquals("DEMO", demo.get("source"));
            var funnel = (Map<?, ?>) demo.get("rectificationFunnel");
            var levels = (Map<?, ?>) demo.get("levelDistribution");
            long count = ((Number) funnel.get("totalInspections")).longValue();
            if ("ALL".equals(domain)) assertEquals(2400, count);
            else domains += count;
            assertEquals(count, levels.values().stream().mapToLong(n -> ((Number) n).longValue()).sum());
            assertEquals(count, inspections.listInspectionDetailsPage(1, 5, null, "DEMO", null, null, domain).getTotal());
            var ranking = (List<?>) demo.get("stallRiskRanking");
            assertFalse(ranking.isEmpty());
            long previousHigh = Long.MAX_VALUE;
            for (Object item : ranking) {
                var row = (Map<?, ?>) item;
                long stall = ((Number) row.get("stallId")).longValue();
                long high = ((Number) row.get("highHazardCount")).longValue();
                assertTrue(high <= previousHigh);
                previousHigh = high;
                assertEquals(high, inspections.listInspectionDetailsPage(1, 1, stall, null, "HIGH_HAZARD", null, domain, true, null).getTotal());
                assertEquals(((Number) row.get("openOrderCount")).longValue(),
                        inspections.listInspectionDetailsPage(1, 1, stall, "OPEN", null, null, domain, true, null).getTotal());
                long samples = ((Number) row.get("totalInspections")).longValue();
                assertTrue(samples > 0);
                assertEquals(samples, inspections.listInspectionDetailsPage(1, 1, stall, null, null, null, domain, true, null).getTotal());
            }
            var exposure = (Map<?, ?>) result.get("clinicalTagExposure");
            assertEquals(db.queryForObject("SELECT COUNT(*) FROM food_ingredient", Long.class),
                    ((Number) exposure.get("ingredientCount")).longValue());
            assertEquals(db.queryForObject("SELECT COUNT(*) FROM food_hazard_control_guide", Long.class),
                    ((Number) exposure.get("guideCount")).longValue());
            assertEquals(db.queryForObject("SELECT COUNT(*) FROM food_dish WHERE status=1 AND (?='ALL' OR data_domain=?)", Long.class, domain, domain),
                    ((Number) exposure.get("activeDishes")).longValue());
            assertEquals(inspections.getOverviewStats(domain).get("totalInspections"),
                    ((Map<?, ?>) result.get("rectificationFunnel")).get("totalInspections"));
            var pending = inspections.listInspectionDetailsPage(1, 5, null, "PENDING", null, null, domain, true, null);
            assertEquals(funnel.get("pendingCount"), pending.getTotal());
            var rows = (List<?>) demo.get("priorityRows");
            assertFalse(rows.isEmpty());
            assertTrue(rows.size() <= 5);
            double previous = Double.POSITIVE_INFINITY;
            for (Object item : rows) {
                var row = (Map<?, ?>) item;
                double risk = ((Number) row.get("compositeRiskScore")).doubleValue();
                assertTrue(risk <= previous);
                previous = risk;
                assertTrue(List.of("PENDING", "SUBMITTED", "REJECTED").contains(row.get("inspectionStatus")));
                assertFalse(row.containsKey("rectificationRemark") || row.containsKey("inspectionEvidence"));
                if (!"ALL".equals(domain)) assertEquals(domain, row.get("dataDomain"));
            }
            String id = ((Map<?, ?>) rows.get(0)).get("inspectionId").toString();
            api.perform(get("/ml-inspection/detail-page").param("demo", "true").param("inspectionId", id)
                    .param("status", "OPEN").param("dataDomain", domain))
                    .andExpect(jsonPath("$.data.total").value(1))
                    .andExpect(jsonPath("$.data.records[0].inspectionSource").value("DEMO"));
            api.perform(get("/ml-inspection/detail-page").param("inspectionId", id))
                    .andExpect(jsonPath("$.data.total").value(0));
        }
        assertEquals(2400, domains);
    }

    @Test
    void demoRecordsStayOutsideBusinessData() {
        var total = inspections.getOverviewStats();
        assertEquals(2400L, total.get("demoInspectionCount"));
        assertEquals(count() - 2400L, total.get("totalInspections"));
        var list = inspections.listInspectionDetailsPage(1, 8, null, "DEMO", null, null, null);
        assertEquals(2400, list.getTotal());
        assertEquals(count() - 2400L, inspections.listInspectionDetailsPage(1, 8, null, null, null, null, null).getTotal());
        var history = inspections.getStallInspectionProfile(1L);
        assertEquals(db.queryForObject("SELECT COUNT(*) FROM hazard_inspection_log WHERE stall_id=1 AND inspection_status != 'REVIEW_REQUIRED' AND (inspection_source IS NULL OR inspection_source != 'DEMO')", Integer.class),
                ((Number) history.get("prevInspections")).intValue());
        var id = db.queryForObject("SELECT MIN(id) FROM hazard_inspection_log WHERE stall_id=1 AND inspection_source='DEMO' AND inspection_status IN ('PENDING','SUBMITTED','REJECTED')", Long.class);
        assertNotNull(id);
        int before = bulletins();
        double initial = score();
        assertDemoReviewDenied(id);
        String status = inspections.getById(id).getInspectionStatus();
        assertThrows(IllegalArgumentException.class, () -> inspections.updateRectification(id, "RECTIFIED", "演示销号"));
        assertEquals(status, inspections.getById(id).getInspectionStatus());
        assertEquals(initial, score());
        assertEquals(before, bulletins());
    }

    @Test
    void portionAndCoverageReachTheClient() throws Exception {
        when(engine.predictDish(any(), any(), any(), any(), anyBoolean(), any(), any(), any(), any()))
                .thenReturn(prediction("SAFE", 8, 0.97));
        api.perform(post("/warning/evaluate").contentType(MediaType.APPLICATION_JSON).content("""
                {"userId":1, "dishIds":[1], "portionGrams":{"1":50}}
                """)).andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.checkedDishCount").value(1))
                .andExpect(jsonPath("$.data.requestedDishCount").value(1))
                .andExpect(jsonPath("$.data.historySaved").value(true))
                .andExpect(jsonPath("$.data.reviewReasons").isNotEmpty())
                .andExpect(jsonPath("$.data.warningLevel").value("YELLOW_CARE"))
                .andExpect(jsonPath("$.data.mealNutritionSummary.totalSodiumMg").value(192.5));
        api.perform(post("/warning/evaluate").contentType(MediaType.APPLICATION_JSON).content("""
                {"userId":1, "dishIds":[1,9999999]}
                """)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.checkedDishCount").value(1))
                .andExpect(jsonPath("$.data.requestedDishCount").value(2))
                .andExpect(jsonPath("$.data.mealNutritionSummary.totalSodiumMg").doesNotExist());
    }

    @Test
    void reviewStatusIsVisibleInLedgerDashboardAndReviewQueue() throws Exception {
        when(engine.predictStallInspection(any())).thenReturn(prediction("MEDIUM_RISK", 62, 0.57));
        String request = """
                {"requestId":"http-check", "stallId":1, "dishId":1,
                 "evaluation":{"stallId":1,"dishName":"番茄炒鸡蛋","violationText":"现场情况待核验"}}
                """;
        for (boolean duplicate : List.of(false, true)) {
            api.perform(post("/ml-inspection/create-from-evaluation").contentType(MediaType.APPLICATION_JSON).content(request))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.inspectionId").isNumber())
                    .andExpect(jsonPath("$.data.deduplicated").value(duplicate))
                    .andExpect(jsonPath("$.data.inspectionStatus").value("REVIEW_REQUIRED"));
        }
        api.perform(get("/ml-inspection/detail-page").param("status", "REVIEW_REQUIRED"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.records[0].inspectionStatus").value("REVIEW_REQUIRED"));
        api.perform(get("/ai-governance/review-queue-page").param("reviewStatus", "REVIEW_REQUIRED"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.records[0].inspectionId").isNumber())
                .andExpect(jsonPath("$.data.records[0].inspectionEvidence").doesNotExist())
                .andExpect(jsonPath("$.data.records[0].rectificationRemark").doesNotExist());
        long id = db.queryForObject("SELECT MAX(id) FROM hazard_inspection_log WHERE inspection_source='ON_SITE'", Long.class);
        api.perform(get("/ai-governance/inspections/{id}/evidence", id))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.observation.description").value("现场情况待核验"))
                .andExpect(jsonPath("$.data.original.reviewRequired").value(true))
                .andExpect(jsonPath("$.data.rules[0].name").value("现场语义巡检研判"))
                .andExpect(jsonPath("$.data.serving").doesNotExist());
        api.perform(get("/ml-inspection/overview-stats"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.demoInspectionCount").value(2400))
                .andExpect(jsonPath("$.data.reviewRequiredCount").isNumber());
        api.perform(get("/ai-governance/analytics").param("dataDomain", "CN"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.rectificationFunnel.reviewRequiredCount").isNumber());
    }

    @Test
    @org.springframework.transaction.annotation.Transactional
    void detailKeepsFirstGradeWhenLaterVerdictsDoNotSync() throws Exception {
        long id = inspections.inspectAndLog(input("evidence-revisions", 27.73)).getInspectionId();
        var first = evidence.read(id);
        assertEquals("HIGH_HAZARD", first.original().level());
        assertEquals("EVIDENCE", first.original().basis());
        assertEquals(27.73, first.observation().envTemp().doubleValue());
        assertEquals(2.0, first.observation().storageHours().doubleValue());
        assertTrue(first.reviews().isEmpty());
        assertNotNull(first.debits());
        revise(id, "FALSE_POSITIVE", "SAFE");
        var opinion = openReview(id);
        opinion.setHumanVerdict("ACCURATE");
        opinion.setCorrectedLevel("HIGH_HAZARD");
        opinion.setReviewNote("仅补录观察，不改工单");
        opinion.setSyncWorkOrder(false);
        governance.submitReviewFeedback(opinion);
        db.update("UPDATE inspection_review_history SET reviewed_at='2026-01-02 12:20:00' WHERE inspection_id=?", id);
        double before = score();
        var detail = evidence.read(id);
        assertEquals("HIGH_HAZARD", detail.original().level());
        assertEquals("SAFE", detail.effectiveLevel());
        assertEquals("DISMISSED", detail.status());
        assertEquals(2, detail.reviews().size());
        assertEquals("PENDING", detail.reviews().get(0).previousStatus());
        assertEquals("DISMISSED", detail.reviews().get(0).resultingStatus());
        assertTrue(detail.reviews().get(0).synced());
        assertFalse(detail.reviews().get(1).synced());
        assertEquals("仅补录观察，不改工单", detail.reviews().get(1).note());
        assertEquals("HIGH_HAZARD", detail.reviews().get(1).correctedLevel());
        assertEquals(0, detail.debits().risk().signum());
        assertNull(detail.legacyFeedback());
        assertEquals(before, score());
        api.perform(get("/ai-governance/inspections/{id}/evidence", id))
                .andExpect(status().isOk())
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.header()
                        .string("Cache-Control", "private, no-store"))
                .andExpect(jsonPath("$.data.reviews.length()").value(2))
                .andExpect(jsonPath("$.data.reviews[0].reviewerId").doesNotExist())
                .andExpect(jsonPath("$.data.reportSnapshot").doesNotExist())
                .andExpect(jsonPath("$.data.requestKey").doesNotExist());
    }

    @Test
    @org.springframework.transaction.annotation.Transactional
    void detailRecoversFieldsIndependentlyWithoutInventingHistory() {
        long id = inspections.inspectAndLog(input("evidence-partial", 26.77)).getInspectionId();
        revise(id, "FALSE_POSITIVE", "SAFE");
        db.update("UPDATE hazard_inspection_log SET inspection_evidence='[',detected_rules='bad' WHERE id=?", id);
        var recovered = evidence.read(id);
        assertEquals("REPORT", recovered.original().basis());
        assertEquals("HIGH_HAZARD", recovered.original().level());
        assertNull(recovered.observation().description());
        assertEquals(2, recovered.warnings().size());
        db.update("UPDATE inspection_accounting SET report_snapshot='broken' WHERE inspection_id=?", id);
        assertEquals("FEEDBACK", evidence.read(id).original().basis());
        db.update("DELETE FROM inspection_review_history WHERE inspection_id=?", id);
        db.update("DELETE FROM inspection_accounting WHERE inspection_id=?", id);
        db.update("UPDATE hazard_inspection_log SET inspection_source=NULL,inspection_evidence=NULL WHERE id=?", id);
        var legacy = evidence.read(id);
        assertEquals("LEGACY", legacy.source());
        assertTrue(legacy.reviews().isEmpty());
        assertEquals("SAFE", legacy.legacyFeedback().correctedLevel());
        assertNull(legacy.debits());
        assertFalse(legacy.rulesRecorded());
        assertNotNull(legacy.workOrderRemark());
        assertNull(legacy.observation().description());
    }

    @Test
    @org.springframework.transaction.annotation.Transactional
    void detailRejectsDemoUnknownSourcesUnboundStaffAndConsumers() throws Exception {
        long id = inspections.inspectAndLog(input("evidence-scope", 25.73)).getInspectionId();
        long demo = db.queryForObject("SELECT MIN(id) FROM hazard_inspection_log WHERE inspection_source='DEMO'", Long.class);
        String url = "/ai-governance/inspections/{id}/evidence";
        api.perform(get(url, demo)).andExpect(status().isNotFound());
        api.perform(get(url, 0)).andExpect(status().isBadRequest());
        api.perform(get(url, Long.MAX_VALUE)).andExpect(status().isNotFound());
        db.update("UPDATE hazard_inspection_log SET inspection_source=NULL WHERE id=?", demo);
        api.perform(get(url, demo)).andExpect(status().isNotFound());
        assertEquals(2400, inspections.listInspectionDetailsPage(1, 8, null, "DEMO", null, null, null).getTotal());
        // Separate records also prevent the MyBatis session cache from reusing an earlier check of the same ID.
        db.update("INSERT INTO hazard_inspection_log(dish_id,stall_id,rectification_remark) VALUES (1,1,?)",
                "例行复核正常：菜品【测试菜品】明厨亮灶与索证索票合规");
        long oldDemo = db.queryForObject("SELECT LAST_INSERT_ID()", Long.class);
        db.update("INSERT INTO hazard_inspection_log(dish_id,stall_id,rectification_remark) VALUES (1,1,'现场复核正常')");
        long ordinary = db.queryForObject("SELECT LAST_INSERT_ID()", Long.class);
        api.perform(get(url, oldDemo)).andExpect(status().isNotFound());
        api.perform(get(url, ordinary)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.original.level").doesNotExist())
                .andExpect(jsonPath("$.data.workOrderRemark").value("现场复核正常"));
        UserContext.setCurrentUserRole("STALL_STAFF");
        UserContext.setCurrentStallId(null);
        api.perform(get(url, id)).andExpect(status().isForbidden());
        UserContext.setCurrentStallId(2L);
        api.perform(get(url, id)).andExpect(status().isNotFound());
        UserContext.setCurrentStallId(1L);
        api.perform(get(url, id)).andExpect(status().isOk());
        db.update("UPDATE hazard_inspection_log SET inspection_source='UNEXPECTED' WHERE id=?", id);
        api.perform(get(url, id)).andExpect(status().isNotFound());
        for (String role : List.of("STUDENT", "TEACHER")) {
            UserContext.setCurrentUserRole(role);
            api.perform(get(url, id)).andExpect(status().isForbidden());
        }
    }

    @Test
    @org.springframework.transaction.annotation.Transactional
    void publicSummariesDoNotLeakNotesOrRawRulesAcrossStalls() throws Exception {
        long id = inspections.inspectAndLog(input("evidence-private", 25.12)).getInspectionId();
        db.update("""
                UPDATE hazard_inspection_log SET rectification_remark='private-note',
                    detected_rules='[{"ruleName":"private-rule"}]', create_time=DATE_ADD(NOW(), INTERVAL 1 DAY)
                WHERE id=?
                """, id);
        UserContext.setCurrentUserRole("STALL_STAFF");
        UserContext.setCurrentStallId(1L);
        api.perform(get("/ai-governance/inspections/{id}/evidence", id))
                .andExpect(jsonPath("$.data.workOrderRemark").value("private-note"));
        for (String role : List.of("STALL_STAFF", "STUDENT", "ADMIN")) {
            UserContext.setCurrentUserRole(role);
            UserContext.setCurrentStallId(2L);
            for (String endpoint : List.of("pending-list", "detail-list", "detail-page", "overview-stats")) {
                String body = api.perform(get("/ml-inspection/" + endpoint).param("stallId", "1").param("dataDomain", "CN"))
                        .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
                assertFalse(body.contains("private-note") || body.contains("private-rule"), endpoint);
                assertFalse(body.contains("inspectionEvidence") || body.contains("contactPhone"), endpoint);
                assertTrue(body.contains("\"PENDING\""), endpoint);
            }
        }
        UserContext.setCurrentUserRole("ADMIN");
        api.perform(get("/ai-governance/inspections/{id}/evidence", id))
                .andExpect(jsonPath("$.data.workOrderRemark").value("private-note"));
    }

    @Test
    @org.springframework.transaction.annotation.Transactional
    void detailAcceptsZeroAndIgnoresUntrustedFieldsAndMismatchedReports() throws Exception {
        fixed("MEDIUM_RISK", 63, null);
        long id = inspections.inspectAndLog(input("evidence-bad-field", 25.49)).getInspectionId();
        var fallback = evidence.read(id);
        assertTrue(fallback.original().ruleFallback());
        assertNull(fallback.original().confidence());
        db.update("UPDATE hazard_inspection_log SET inspection_evidence=?,detected_rules=? WHERE id=?",
                """
                {"input":{"envTemp":0,"storageHours":0,"violationText":{"raw":"hidden-value"}},
                 "model":"UNKNOWN","riskScore":-42,"needsHumanReview":"true","raw":"hidden-value"}
                """, """
                [null, {"ruleName":"交叉接触","hazardLevel":"HIGH","unexpected":"hidden-value"}]
                """, id);
        db.update("UPDATE inspection_accounting SET report_snapshot=? WHERE inspection_id=?",
                "{\"dishId\":99999,\"dishName\":\"hidden-value\"}", id);
        var detail = evidence.read(id);
        assertEquals(0, detail.observation().envTemp().signum());
        assertEquals(0, detail.observation().storageHours().signum());
        assertEquals("交叉接触", detail.rules().get(0).name());
        assertNull(detail.original().ruleFallback());
        assertEquals(63, detail.original().riskScore().intValue());
        assertFalse(api.perform(get("/ai-governance/inspections/{id}/evidence", id))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString().contains("hidden-value"));
    }

    @Test
    void concurrentRetriesAndClosingAreIdempotent() throws Exception {
        int before = count(), notices = bulletins();
        double initial = score();
        var pool = Executors.newFixedThreadPool(2);
        Callable<DishSafetyReportVO> issue = () -> {
            UserContext.setCurrentUserId(1L);
            UserContext.setCurrentUserRole("ADMIN");
            try { return inspections.inspectAndLog(input("repeated", 29)); }
            finally { UserContext.clear(); }
        };
        try {
            var results = pool.invokeAll(List.of(issue, issue), 30, TimeUnit.SECONDS);
            var first = results.get(0).get();
            var second = results.get(1).get();
            assertEquals(first.getInspectionId(), second.getInspectionId());
            assertNotEquals(first.getDeduplicated(), second.getDeduplicated());
            assertEquals("PENDING", first.getInspectionStatus());
            assertEquals(before + 1, count());
            assertEquals(notices + 1, bulletins());
            assertEquals(initial - 3, score());
            assertThrows(IllegalArgumentException.class, () -> inspections.inspectAndLog(input("repeated", 30)));
            assertTrue(inspections.updateRectification(first.getInspectionId(), "RECTIFIED", "完成"));
            assertTrue(inspections.updateRectification(first.getInspectionId(), "RECTIFIED", "重复确认"));
            assertEquals(initial - 1, score());
            assertEquals(notices, bulletins());
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void changedEvidenceAndHigherRiskSurviveDeduplication() {
        int notices = bulletins();
        var request = new StallInspectionWorkOrderDTO();
        request.setStallId(1L);
        request.setDishId(1L);
        request.setViolationText("现场问题一");
        when(engine.predictStallInspection(any())).thenReturn(prediction("MEDIUM_RISK", 61, 0.95));
        var first = inspections.createWorkOrderFromEvaluation(request);
        assertEquals(first.get("inspectionId"), inspections.createWorkOrderFromEvaluation(request).get("inspectionId"));
        request.setViolationText("现场问题二");
        when(engine.predictStallInspection(any())).thenReturn(prediction("HIGH_HAZARD", 91, 0.95));
        var second = inspections.createWorkOrderFromEvaluation(request);
        assertNotEquals(first.get("inspectionId"), second.get("inspectionId"));
        assertEquals("HIGH_HAZARD", second.get("mlPredictedLevel"));
        assertEquals(91, ((Number) second.get("compositeRiskScore")).intValue());
        assertEquals(notices + 1, bulletins());
        assertTrue(inspections.getById((Long) second.get("inspectionId")).getInspectionEvidence().contains("现场问题二"));
    }

    @Test
    void uncertainResultsRequireReviewBeforeSideEffects() {
        int notices = bulletins();
        double initial = score();
        when(engine.predictDish(any(), any(), any(), any(), anyBoolean(), any(), any(), any(), any()))
                .thenReturn(prediction("HIGH_HAZARD", 91, null));
        var report = inspections.inspectAndLog(input("uncertain", 33));
        assertEquals("REVIEW_REQUIRED", report.getInspectionStatus());
        assertEquals(initial, score());
        assertEquals(notices, bulletins());
        var queue = governance.getReviewQueuePage(1, 50, "CN", 1L, "REVIEW_REQUIRED", null);
        assertTrue(queue.getRecords().stream().anyMatch(r -> report.getInspectionId().equals(r.get("inspectionId"))));
        assertThrows(IllegalArgumentException.class,
                () -> inspections.updateRectification(report.getInspectionId(), "RECTIFIED", "尚未核验"));
        var review = openReview(report.getInspectionId());
        review.setCorrectedLevel("HIGH_HAZARD");
        review.setHumanVerdict("ACCURATE");
        assertThrows(IllegalArgumentException.class, () -> governance.submitReviewFeedback(review));
        review.setReviewNote("已核验");
        governance.submitReviewFeedback(review);
        governance.submitReviewFeedback(review);
        assertEquals(initial - 3, score());
        assertEquals(notices + 1, bulletins());
        assertEquals("PENDING", inspections.getById(report.getInspectionId()).getInspectionStatus());
    }

    @Test
    void failedInsertNeverReturnsSuccessfulReceiptAndScoreFailureRollsBack() throws Exception {
        int before = count(), notices = bulletins();
        double initial = score();
        for (String change : List.of("INSERT ON hazard_inspection_log", "UPDATE ON canteen_stall")) {
            db.execute("CREATE TRIGGER test_failed_write BEFORE " + change
                    + " FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='simulated write failure'");
            try {
                api.perform(post("/ml-inspection/run").contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"dishId":1,"currentEnvTemp":31,"currentStorageHours":2,"requestId":"write-error"}
                                """))
                        .andExpect(status().isInternalServerError())
                        .andExpect(jsonPath("$.code").value(500))
                        .andExpect(jsonPath("$.data.inspectionId").doesNotExist());
                assertEquals(before, count());
                assertEquals(initial, score());
                assertEquals(notices, bulletins());
            } finally {
                db.execute("DROP TRIGGER test_failed_write");
            }
        }
        assertNotNull(inspections.inspectAndLog(input("write-error", 31)).getInspectionId());
        assertEquals(before + 1, count());
    }

    @Test
    void batchReviewIsSeparateFromNewOrdersAndRepeatedScans() {
        int notices = bulletins();
        double initial = score();
        when(engine.predictDish(any(), any(), any(), any(), anyBoolean(), any(), any(), any(), any()))
                .thenReturn(prediction("MEDIUM_RISK", 60, 0.63));
        BatchRiskScanDTO batch = new BatchRiskScanDTO();
        batch.setStallId(1L);
        batch.setMaxDishes(1);
        batch.setRequestId("review-batch");
        batch.setAutoCreateWorkOrders(true);
        batch.setStorageHours(3.0);
        batch.setEnvTemp(27.0);
        var result = governance.runScenarioBatchScan(batch);
        assertEquals(1, result.get("reviewRequiredRecords"));
        assertEquals(0, result.get("createdWorkOrders"));
        var retry = governance.runScenarioBatchScan(batch);
        assertEquals(0, retry.get("reviewRequiredRecords"));
        assertEquals(0, retry.get("failedWorkOrders"));
        assertEquals(0, retry.get("createdWorkOrders"));
        var item = (java.util.Map<?, ?>) ((List<?>) retry.get("items")).get(0);
        assertEquals(true, item.get("deduplicated"));
        var review = openReview((Long) item.get("inspectionId"));
        var basis = evidence.read(review.getInspectionId());
        assertEquals("BATCH", basis.source());
        assertEquals(List.of("LOW_CONFIDENCE"), basis.decision().reviewReasons());
        assertEquals(27, basis.observation().envTemp().intValue());
        assertEquals(3, basis.observation().storageHours().intValue());
        review.setReviewNote("复核未发现现场问题");
        review.setHumanVerdict("FALSE_POSITIVE");
        review.setCorrectedLevel("SAFE");
        governance.submitReviewFeedback(review);
        assertEquals("DISMISSED", inspections.getById(review.getInspectionId()).getInspectionStatus());
        assertEquals(initial, score());
        assertEquals(notices, bulletins());
    }

    @Test
    @org.springframework.transaction.annotation.Transactional
    void missingOriginalGradeCannotBeRecordedAsSafeOrCompared() {
        fixed("HIGH_HAZARD", 91, 0.4);
        long id = inspections.inspectAndLog(input("review-missing-grade", 26.3)).getInspectionId();
        double before = score();
        for (String legacy : new String[]{null, "", "UNKNOWN"}) {
            db.update("UPDATE hazard_inspection_log SET ml_predicted_level=? WHERE id=?", legacy, id);
            var error = assertThrows(IllegalArgumentException.class, () -> revise(id, "ACCURATE", "SAFE"));
            assertTrue(error.getMessage().contains("原始预测等级"));
            assertEquals("REVIEW_REQUIRED", inspections.getById(id).getInspectionStatus());
            assertEquals(0, db.queryForObject("SELECT COUNT(*) FROM ai_review_feedback WHERE inspection_id=?", Integer.class, id));
            assertEquals(0, db.queryForObject("SELECT COUNT(*) FROM inspection_review_history WHERE inspection_id=?", Integer.class, id));
            assertEquals(before, score());
        }
    }

    @Test
    void concurrentRetriesStoreOneDecisionAndReplayTheOriginalAfterAnotherReview() throws Exception {
        fixed("HIGH_HAZARD", 90, 0.5);
        double before = score();
        int notices = bulletins();
        long id = inspections.inspectAndLog(input("receipt-high", 27.96)).getInspectionId();
        var operation = openReview(id);
        operation.setHumanVerdict("ACCURATE");
        operation.setCorrectedLevel("HIGH_HAZARD");
        operation.setReviewNote("首次核验");
        var pool = Executors.newFixedThreadPool(2);
        try {
            var barrier = new java.util.concurrent.CyclicBarrier(2);
            Callable<Object> send = () -> {
                UserContext.setCurrentUserRole("ADMIN");
                UserContext.setCurrentUserId(1L);
                try {
                    barrier.await(10, TimeUnit.SECONDS);
                    return governance.submitReviewFeedback(operation);
                } finally { UserContext.clear(); }
            };
            var replies = pool.invokeAll(List.of(send, send), 30, TimeUnit.SECONDS);
            Object original = replies.get(0).get();
            assertEquals(original, replies.get(1).get());
            assertDisposition(id, "PENDING", "HIGH_HAZARD", before - 3, notices + 1);
            assertEquals(1, evidence.read(id).reviews().size());
            assertEquals(1, db.queryForObject("SELECT COUNT(*) FROM inspection_review_receipt WHERE inspection_id=?", Integer.class, id));
            revise(id, "FALSE_POSITIVE", "SAFE");
            assertEquals(original, governance.submitReviewFeedback(operation));
            operation.setReviewNote("尝试修改原操作");
            assertThrows(ReviewConflictException.class, () -> governance.submitReviewFeedback(operation));
            assertEquals(2, evidence.read(id).reviews().size());
            assertDisposition(id, "DISMISSED", "SAFE", before, notices);
        } finally { pool.shutdownNow(); }
    }

    @Test
    void competingAdministratorsCannotOverwriteEvenANoteOnlyReview() throws Exception {
        long id = inspections.inspectAndLog(input("competing-admin", 26.56)).getInspectionId();
        var left = openReview(id);
        var right = openReview(id);
        double before = score();
        var pool = Executors.newFixedThreadPool(2);
        var barrier = new java.util.concurrent.CyclicBarrier(2);
        try {
            List<Callable<String>> tasks = List.of(left, right).stream().<Callable<String>>map(op -> () -> {
                UserContext.setCurrentUserRole("ADMIN");
                UserContext.setCurrentUserId(op == left ? 1L : 2L);
                op.setSyncWorkOrder(false);
                op.setCorrectedLevel("MEDIUM_RISK");
                op.setHumanVerdict("FALSE_POSITIVE");
                op.setReviewNote(op == left ? "补录一" : "补录二");
                try {
                    barrier.await(10, TimeUnit.SECONDS);
                    governance.submitReviewFeedback(op);
                    return "ok";
                } catch (ReviewConflictException expected) {
                    return "conflict";
                } finally { UserContext.clear(); }
            }).toList();
            var replies = pool.invokeAll(tasks, 30, TimeUnit.SECONDS);
            assertEquals(java.util.Set.of("ok","conflict"), java.util.Set.of(replies.get(0).get(), replies.get(1).get()));
            var detail = evidence.read(id);
            assertNotEquals(left.getExpectedVersion(), detail.reviewVersion());
            assertEquals(1, detail.reviews().size());
            assertFalse(detail.reviews().get(0).synced());
            assertEquals("HIGH_HAZARD", detail.effectiveLevel());
            assertEquals(before, score());
        } finally { pool.shutdownNow(); }
    }

    @Test
    void reviewVersionRequiredAndChangedOrderRejectedViaHttp() throws Exception {
        long id = inspections.inspectAndLog(input("stale-review", 26.87)).getInspectionId();
        var op = openReview(id);
        op.setHumanVerdict("ACCURATE");
        op.setCorrectedLevel("HIGH_HAZARD");
        var json = new com.fasterxml.jackson.databind.ObjectMapper();
        var path = "/ai-governance/review-feedback";
        String body = json.writeValueAsString(op);
        op.setExpectedVersion(null);
        api.perform(post(path).contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(op)))
                .andExpect(status().isBadRequest());
        inspections.updateRectification(id, "SUBMITTED", "已提交整改");
        api.perform(post(path).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value(409));
        assertTrue(evidence.read(id).reviews().isEmpty());
    }

    @Test
    void failedReceiptRollsBackReviewAndCanRetrySameOperation() {
        long id = inspections.inspectAndLog(input("receipt-failure", 28.81)).getInspectionId();
        double start = score();
        int notices = bulletins();
        var op = openReview(id);
        op.setCorrectedLevel("SAFE");
        op.setHumanVerdict("FALSE_POSITIVE");
        db.execute("CREATE TRIGGER fail_receipt BEFORE INSERT ON inspection_review_receipt "
                + "FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='test receipt failed'");
        try {
            assertThrows(org.springframework.dao.DataAccessException.class, () -> governance.submitReviewFeedback(op));
            assertEquals(op.getExpectedVersion(), evidence.read(id).reviewVersion());
            assertTrue(evidence.read(id).reviews().isEmpty());
            assertEquals(0, db.queryForObject("SELECT COUNT(*) FROM ai_review_feedback WHERE inspection_id=?", Integer.class, id));
            assertEquals("PENDING", inspections.getById(id).getInspectionStatus());
            assertEquals(start, score());
            assertEquals(notices, bulletins());
        } finally { db.execute("DROP TRIGGER fail_receipt"); }
        governance.submitReviewFeedback(op);
        assertEquals(1, evidence.read(id).reviews().size());
    }

    @Test
    @org.springframework.transaction.annotation.Transactional
    void policyModelAndDecisionRemainAtCreationAndAChangeBreaksShortTermDeduplication() {
        var p = prediction("MEDIUM_RISK", 61.56, 0.7799);
        p.setModelVersion("weights-a");
        p.setPredictionSet(List.of("LOW_RISK", "MEDIUM_RISK"));
        p.setClassProbabilities(Map.of("LOW_RISK", 0.2201, "MEDIUM_RISK", 0.7799));
        p.setReviewThresholds(Map.of("entropy", 0.48, "highRiskTail", 0.22));
        p.setReviewReasons(List.of("MULTIPLE_GRADES"));
        p.setNeedsHumanReview(true);
        when(engine.predictDish(any(), any(), any(), any(), anyBoolean(), any(), any(), any(), any())).thenReturn(p);
        db.update("UPDATE sys_ai_policy_config SET review_confidence_floor=0.78, policy_mode='BALANCED' WHERE id=1");
        long first = inspections.inspectAndLog(input("snapshot-request-1", 22.43)).getInspectionId();
        var detail = evidence.read(first);
        var basis = detail.decision();
        assertEquals(1, basis.schemaVersion());
        assertEquals("weights-a", basis.modelVersion());
        assertEquals(0.7799, detail.original().confidence().doubleValue());
        assertEquals(0.78, basis.policy().reviewConfidenceFloor().doubleValue());
        assertEquals(List.of("MULTIPLE_GRADES", "LOW_CONFIDENCE"), basis.reviewReasons());
        assertEquals(0.2201, basis.classProbabilities().get("LOW_RISK"));
        assertEquals(0.48, basis.reviewThresholds().get("entropy"));
        assertEquals("℃", basis.units().get("envTemp"));
        assertEquals("REVIEW_REQUIRED", basis.initialStatus());
        db.update("UPDATE sys_ai_policy_config SET review_confidence_floor=0.90, policy_mode='CUSTOM' WHERE id=1");
        long second = inspections.inspectAndLog(input("snapshot-request-2", 22.43)).getInspectionId();
        assertNotEquals(first, second);
        assertEquals("CUSTOM", evidence.read(second).decision().policy().mode());
        p.setModelVersion("weights-b");
        long third = inspections.inspectAndLog(input("snapshot-request-3", 22.43)).getInspectionId();
        assertNotEquals(second, third);
        assertEquals("weights-b", evidence.read(third).decision().modelVersion());
        assertEquals(first, inspections.inspectAndLog(input("snapshot-request-1", 22.43)).getInspectionId());
        revise(first, "FALSE_POSITIVE", "SAFE");
        db.update("UPDATE food_dish SET dish_name='新菜单名称' WHERE id=1");
        db.update("DELETE FROM dish_ingredient_relation WHERE dish_id=1");
        assertFalse(detail.observation().recipeInput().ingredients().isEmpty());
        assertEquals(detail.observation().recipeInput(), evidence.read(first).observation().recipeInput());
        assertEquals(detail.dishName(), evidence.read(first).dishName());
        assertEquals(basis, evidence.read(first).decision());
        db.update("UPDATE hazard_inspection_log SET inspection_evidence=? WHERE id=?",
                "{\"decision\":{\"schemaVersion\":987,\"policy\":{\"mode\":\"future\"}}}", first);
        assertNull(evidence.read(first).decision());
        assertTrue(evidence.read(first).warnings().stream().anyMatch(w -> w.contains("版本")));
    }

    @Test
    @org.springframework.transaction.annotation.Transactional
    void disagreementOverridesHighConfidenceAndIsReplayedWithoutRunningModels() {
        var request = new StallInspectionWorkOrderDTO();
        request.setStallId(1L);
        request.setDishId(1L);
        request.setViolationText("现场复核，设备状态待确认");
        request.setNeedsHumanReview(false);
        var prediction = prediction("HIGH_HAZARD", 93, .81);
        var facts = new InspectionAdvice("UNCERTAIN", false, "SAFE", .93, "HIGH_HAZARD", .98,
                "HIGH_HAZARD", .81, .64, .15, false, "stack-nyc-v1", .844388, .86, null);
        prediction.setReviewAdvice(facts);
        when(engine.predictStallInspection(any())).thenReturn(prediction);
        db.update("UPDATE sys_ai_policy_config SET review_confidence_floor=.78, auto_bulletin_enabled=1 WHERE id=1");
        double before = score();
        int notices = bulletins();
        long id = (Long) inspections.createWorkOrderFromEvaluation(request).get("inspectionId");
        assertEquals(before, score());
        assertEquals(notices, bulletins());
        db.update("UPDATE sys_ai_policy_config SET review_confidence_floor=.95 WHERE id=1");
        var detail = evidence.read(id);
        assertEquals("REVIEW_REQUIRED", detail.status());
        assertEquals(.78, detail.decision().policy().reviewConfidenceFloor().doubleValue());
        assertEquals(List.of("UNCERTAIN_TEXT", "MODEL_DISAGREEMENT"), detail.decision().reviewReasons());
        assertEquals(facts, detail.decision().reviewAdvice());
        org.mockito.Mockito.verify(engine, org.mockito.Mockito.times(1)).predictStallInspection(any());
    }

    @Test
    @org.springframework.transaction.annotation.Transactional
    void adminCanSampleAnUnflaggedCaseAndOnlyVerifiedLatestDecisionsCanTeach() throws Exception {
        String version = "sha256:" + "a".repeat(64);
        var request = new StallInspectionWorkOrderDTO();
        request.setStallId(1L);
        request.setDishId(1L);
        request.setViolationText("测试现场抽查样本甲");
        var p = prediction("LOW_RISK", 34, .90);
        p.setModelVersion(version);
        p.setClassProbabilities(Map.of("SAFE", .02, "LOW_RISK", .90, "MEDIUM_RISK", .02, "HIGH_HAZARD", .06));
        p.setReviewAdvice(new InspectionAdvice("PRESENT", false, "LOW_RISK", .71, "LOW_RISK", .94,
                "LOW_RISK", .90, .84, .15, false, "stack-nyc-v1", .844388, .93,
                new InspectionAdvice.HighRisk("inspection-guard-v1", .18, .03, .22, List.of())));
        when(engine.predictStallInspection(any())).thenReturn(p);
        db.update("UPDATE sys_ai_policy_config SET review_confidence_floor=.78, force_rule_fallback=0 WHERE id=1");
        long id = (Long) inspections.createWorkOrderFromEvaluation(request).get("inspectionId");
        db.update("UPDATE hazard_inspection_log SET create_time=NOW()-INTERVAL 1 DAY WHERE id=?", id);
        var sample = governance.getReviewQueuePage(8, 5, null, 1L, "SPOT_CHECK", null);
        assertNull(sample.getSummary());
        assertEquals(1, sample.getTotal());
        assertEquals(id, ((Number) sample.getRecords().get(0).get("inspectionId")).longValue());
        assertEquals(0, governance.getReviewQueuePage(1, 5, null, 2L, "SPOT_CHECK", null).getTotal());
        assertEquals(0, governance.getReviewQueuePage(1, 5, "US", 1L, "SPOT_CHECK", null).getTotal());
        assertTrue(governance.reviewLearning().groups().isEmpty());
        revise(id, "FALSE_NEGATIVE", "HIGH_HAZARD");
        assertEquals(0, governance.getReviewQueuePage(1, 5, null, 1L, "SPOT_CHECK", null).getTotal());
        var report = governance.reviewLearning();
        assertEquals(1, report.groups().size());
        assertEquals(1, report.groups().get(0).missed());
        assertNull(report.groups().get(0).candidate());
        assertEquals("COLLECTING", report.groups().get(0).status());
        var body = api.perform(get("/ai-governance/review-learning")).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.groups[0].raisedToHigh").value(1)).andReturn().getResponse();
        assertEquals("private, no-store", body.getHeader("Cache-Control"));
        for (String secret : List.of("reviewer", "stallId", "inspectionId", "descriptionHash", "抽查样本甲", "复核记录"))
            assertFalse(body.getContentAsString(java.nio.charset.StandardCharsets.UTF_8).contains(secret));
        // A newer opinion must not leave the earlier label in the training set.
        var opinion = openReview(id);
        opinion.setSyncWorkOrder(false);
        opinion.setHumanVerdict("FALSE_NEGATIVE");
        opinion.setCorrectedLevel("MEDIUM_RISK");
        opinion.setReviewNote("仅保留意见");
        governance.submitReviewFeedback(opinion);
        assertTrue(governance.reviewLearning().groups().isEmpty());
        assertEquals(1, governance.reviewLearning().exclusions().get("OPINION_ONLY"));
        revise(id, "ACCURATE", "LOW_RISK");
        var corrected = governance.reviewLearning().groups().get(0);
        assertEquals(1, corrected.usable());
        assertEquals(0, corrected.missed());
        request.setViolationText("测试 现场抽查样本甲");
        long repeat = (Long) inspections.createWorkOrderFromEvaluation(request).get("inspectionId");
        assertNotEquals(id, repeat);
        db.update("UPDATE hazard_inspection_log SET create_time=NOW()-INTERVAL 1 HOUR WHERE id=?", repeat);
        var noNote = openReview(repeat);
        noNote.setSyncWorkOrder(true);
        noNote.setHumanVerdict("ACCURATE");
        noNote.setCorrectedLevel("LOW_RISK");
        governance.submitReviewFeedback(noNote);
        assertEquals(1, governance.reviewLearning().exclusions().get("NO_NOTE"));
        revise(repeat, "FALSE_NEGATIVE", "HIGH_HAZARD");
        assertEquals(1, governance.reviewLearning().exclusions().get("CONFLICT"));
        assertEquals(0, governance.reviewLearning().groups().get(0).missed());
        revise(repeat, "ACCURATE", "LOW_RISK");
        assertEquals(1, governance.reviewLearning().duplicates());
        assertEquals(1, governance.reviewLearning().groups().get(0).usable());
        db.update("UPDATE hazard_inspection_log SET inspection_source='DEMO' WHERE id=?", repeat);
        sqlSession.clearCache(); // JDBC 写入不经过 MyBatis，清除本事务内读到的旧快照。
        assertEquals(0, governance.reviewLearning().duplicates());
        db.update("UPDATE hazard_inspection_log SET inspection_evidence='{}' WHERE id=?", id);
        sqlSession.clearCache();
        assertTrue(governance.reviewLearning().groups().isEmpty());
        assertEquals(1, governance.reviewLearning().exclusions().get("INELIGIBLE_EVIDENCE"));
        for (String role : List.of("STALL_STAFF", "USER")) {
            UserContext.setCurrentUserRole(role);
            UserContext.setCurrentStallId(1L);
            assertThrows(com.campus.foodsurveillance.exception.AccessDeniedException.class, governance::reviewLearning);
            assertThrows(com.campus.foodsurveillance.exception.AccessDeniedException.class,
                    () -> governance.getReviewQueuePage(1, 10, null, 1L, "SPOT_CHECK", null));
        }
    }

    @Test
    @org.springframework.transaction.annotation.Transactional
    void agreementDoesNotSuppressBranchTailOrMultipleObservations() {
        var request = new StallInspectionWorkOrderDTO();
        request.setStallId(1L);
        request.setDishId(1L);
        request.setViolationText("生熟混放，发现鼠迹");
        var p = prediction("LOW_RISK", 32, .91);
        var signal = new InspectionAdvice.HighRisk("inspection-guard-v1", .22, .04, .22,
                List.of("CONTAMINATION", "PESTS"));
        p.setReviewAdvice(new InspectionAdvice("PRESENT", false, "LOW_RISK", .70, "LOW_RISK", .95,
                "LOW_RISK", .91, .83, .15, false, "stack-nyc-v1", .844388, .94, signal));
        when(engine.predictStallInspection(any())).thenReturn(p);
        var before = score();
        var notices = bulletins();
        long id = (Long) inspections.createWorkOrderFromEvaluation(request).get("inspectionId");
        var detail = evidence.read(id);
        assertEquals("REVIEW_REQUIRED", detail.status());
        assertEquals(List.of("BRANCH_HIGH_TAIL", "COMPOUND_EVIDENCE"), detail.decision().reviewReasons());
        assertEquals(signal, detail.decision().reviewAdvice().highRisk());
        assertEquals(before, score());
        assertEquals(notices, bulletins());
    }

    @Test
    void directChineseEvidenceHoldsConfidentLowScoreForReviewAndSurvivesReadback() {
        var request = new StallInspectionWorkOrderDTO();
        request.setStallId(1L);
        request.setDishId(1L);
        request.setViolationText("冷库内生熟食物放在一起");
        var p = prediction("LOW_RISK", 32, .97);
        var signal = new InspectionAdvice.HighRisk("inspection-guard-v2", .002, .004, .22,
                List.of("CN_RAW_READY", "CONTAMINATION"));
        p.setReviewAdvice(new InspectionAdvice("PRESENT", false, "LOW_RISK", .98, "LOW_RISK", .96,
                "LOW_RISK", .97, .95, .15, false, "stack-nyc-v1", .844388, .986, signal));
        when(engine.predictStallInspection(any())).thenReturn(p);
        var before = score();
        var notices = bulletins();
        var detail = evidence.read((Long) inspections.createWorkOrderFromEvaluation(request).get("inspectionId"));
        assertEquals("REVIEW_REQUIRED", detail.status());
        assertEquals(List.of("CN_DIRECT_EVIDENCE"), detail.decision().reviewReasons());
        assertEquals(signal, detail.decision().reviewAdvice().highRisk());
        assertEquals(before, score());
        assertEquals(notices, bulletins());
    }

    @Test
    void exposureOnDifferentBatchesSurvivesReviewWithoutAutomaticAction() {
        var request = new StallInspectionWorkOrderDTO();
        request.setStallId(1L);
        request.setDishId(1L);
        request.setViolationText("一批回收油已清运，另一批回收油继续供餐");
        var p = prediction("LOW_RISK", 32, .97);
        var signal = new InspectionAdvice.HighRisk("inspection-guard-v1", .002, .004, .22, List.of());
        var exposure = new InspectionAdvice.Exposure("cn-exposure-v1", List.of("REUSE"), null, List.of("REUSE"), null);
        var chinese = new InspectionAdvice.ChineseEvidence("cn-evidence-v1", "a".repeat(64),
                .41, .22, false, "MIXED", null, exposure);
        p.setReviewAdvice(new InspectionAdvice("PRESENT", false, "LOW_RISK", .98, "LOW_RISK", .96,
                "LOW_RISK", .97, .95, .15, false, "stack-nyc-v1", .844388, .986, signal, chinese));
        when(engine.predictStallInspection(any())).thenReturn(p);
        var before = score();
        var notices = bulletins();
        var detail = evidence.read((Long) inspections.createWorkOrderFromEvaluation(request).get("inspectionId"));
        assertEquals("REVIEW_REQUIRED", detail.status());
        assertEquals(List.of("CN_EXPOSURE_REVIEW"), detail.decision().reviewReasons());
        assertEquals(exposure, detail.decision().reviewAdvice().chinese().exposure());
        assertEquals(before, score());
        assertEquals(notices, bulletins());
    }

    @Test
    void onSiteRecordsPreviewMismatchAndRejectsOversizedEvidenceWithoutPartialWrites() {
        var request = new StallInspectionWorkOrderDTO();
        request.setStallId(1L);
        request.setDishId(1L);
        request.setViolationText("复查现场交接登记");
        request.setPredictedLevel("SAFE");
        request.setRiskScore(12.0);
        when(engine.predictStallInspection(any())).thenAnswer(i -> prediction("MEDIUM_RISK", 61, 0.95));
        long id = (Long) inspections.createWorkOrderFromEvaluation(request).get("inspectionId");
        var saved = evidence.read(id);
        assertEquals(List.of("LEVEL_CHANGED","SCORE_CHANGED"), saved.decision().reviewReasons());
        assertNull(saved.observation().recipeInput());
        assertEquals("REVIEW_REQUIRED", saved.status());
        assertEquals("复查现场交接登记", saved.observation().description());
        int before = count();
        request.setViolationText("超长".repeat(12000));
        assertThrows(IllegalArgumentException.class, () -> inspections.createWorkOrderFromEvaluation(request));
        assertEquals(before, count());
    }

    @Test
    void reviewHistoryFailureRollsBackDecisionScoreAndNotice() {
        double start = score();
        int notices = bulletins();
        long id = inspections.inspectAndLog(input("review-rollback", 27.4)).getInspectionId();
        db.execute("CREATE TRIGGER test_review_failure BEFORE INSERT ON inspection_review_history "
                + "FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='simulated review failure'");
        try {
            assertThrows(RuntimeException.class, () -> revise(id, "FALSE_POSITIVE", "SAFE"));
            assertEquals(0, db.queryForObject("SELECT COUNT(*) FROM ai_review_feedback WHERE inspection_id=?", Integer.class, id));
            assertEquals("PENDING", inspections.getById(id).getInspectionStatus());
            assertEquals(start - 3, score());
            assertEquals(notices + 1, bulletins());
        } finally {
            db.execute("DROP TRIGGER test_review_failure");
        }
        revise(id, "FALSE_POSITIVE", "SAFE");
        assertDisposition(id, "DISMISSED", "SAFE", start, notices);
    }

    @Test
    @org.springframework.transaction.annotation.Transactional
    void onSiteReviewUsesRealDeliveryRunAndDoesNotUndoManualPause() {
        long supplier = trace.supplier(Ledger.FIELD, "chain-vendor", new Supplier("V221", "流程联调供应商"));
        long egg = db.queryForObject("SELECT id FROM food_ingredient WHERE name='鸡蛋'", Long.class);
        UserContext.setCurrentUserRole("STALL_STAFF");
        UserContext.setCurrentStallId(1L);
        UserContext.setCurrentUserId(2L);
        var now = LocalDateTime.now().withNano(0);
        long receipt = trace.receive(Ledger.FIELD, "chain-in", new Receipt(1L, supplier, egg, "CHAIN-A",
                "R-221", now.minusHours(2), true, Unit.枚, BigDecimal.TEN));
        long run = trace.serve(Ledger.FIELD, "chain-out", new Serving(1L, 1L, Scene.DELIVERY, Meal.配送,
                "DEL-221", now, now.plusMinutes(30), false, List.of(new Usage(receipt, BigDecimal.ONE))));

        UserContext.clear();
        UserContext.setCurrentUserRole("ADMIN");
        UserContext.setCurrentUserId(1L);
        long lot = db.queryForObject("SELECT lot_id FROM trace_receipt WHERE id=?", Long.class, receipt);
        trace.lotState(Ledger.FIELD, "chain-hold", lot, new Switch(false, "另有批次凭证待核对"));
        var request = new StallInspectionWorkOrderDTO();
        request.setStallId(1L);
        request.setDishId(1L);
        request.setRequestId("chain-inspection");
        request.setViolationText("核查配送餐次的交接记录");
        when(engine.predictStallInspection(any())).thenReturn(prediction("HIGH_HAZARD", 89, 0.98));
        long id = (Long) inspections.createWorkOrderFromEvaluation(request).get("inspectionId");
        trace.linkReview(Ledger.FIELD, "chain-link", run, new Review(id, "按原始记录核对门店、菜品和日期"));
        revise(id, "FALSE_POSITIVE", "SAFE");
        var linked = evidence.read(id);
        assertEquals("DEL-221", linked.serving().pot());
        assertFalse(linked.serving().complete());
        assertEquals(1, linked.serving().lots().size());
        assertEquals("鸡蛋", linked.serving().lots().get(0).ingredient());
        assertEquals(0, BigDecimal.ONE.compareTo(linked.serving().lots().get(0).quantity()));
        assertEquals("枚", linked.serving().lots().get(0).unit());
        assertEquals("SAFE", linked.effectiveLevel());
        assertNotEquals(linked.original().level(), linked.effectiveLevel());
        var scenes = (List<?>) traceQueries.stats(Ledger.FIELD, 1L).get("scenes");
        var delivery = (Map<?,?>) scenes.stream().filter(o -> "DELIVERY".equals(((Map<?,?>) o).get("scene")))
                .findFirst().orElseThrow();
        assertEquals(1L, delivery.get("reviewed"));
        assertEquals(1, ((Number)delivery.get("falsePositive")).intValue());

        UserContext.clear();
        UserContext.setCurrentUserRole("STUDENT");
        UserContext.setCurrentUserId(3L);
        var summary = traceQueries.publicSummary(1L, now.toLocalDate(), Meal.配送).stream()
                .filter(row -> "DEL-221".equals(row.get("pot"))).findFirst().orElseThrow();
        assertEquals(1, ((Number)summary.get("paused")).intValue());
        assertEquals("鸡蛋", summary.get("ingredients"));
        assertFalse(summary.toString().contains("CHAIN-A"));
    }

    private record Investigation(long id, long run, long lot, long other, long receipt) {}

    private Investigation restaurantInvestigation() {
        var now=LocalDateTime.now().withNano(0);
        long supplier=trace.supplier(Ledger.FIELD,"restaurant-supplier",new Supplier("K240","隔离测试供货方"));
        long egg=db.queryForObject("SELECT id FROM food_ingredient WHERE name='鸡蛋'",Long.class);
        long receipt=trace.receive(Ledger.FIELD,"in1",new Receipt(1L,supplier,egg,"K240-1","A240-1",
                now.minusHours(3),true,Unit.枚,BigDecimal.TEN));
        long other=trace.receive(Ledger.FIELD,"in2",new Receipt(1L,supplier,egg,"K240-2","A240-2",
                now.minusHours(2),true,Unit.枚,BigDecimal.TEN));
        long run=trace.serve(Ledger.FIELD,"cook",new Serving(1L,1L,Scene.RESTAURANT,Meal.午餐,
                "K240",now,now.plusMinutes(30),false,List.of(new Usage(receipt,BigDecimal.ONE))));
        var input=new StallInspectionWorkOrderDTO();
        input.setRequestId("restaurant-temperature");
        input.setViolationText("隔离测试，餐厅保温槽温控记录异常，核对领料凭据");
        input.setDishId(1L);
        input.setStallId(1L);
        when(engine.predictStallInspection(any())).thenReturn(prediction("HIGH_HAZARD",88,0.95));
        long id=(Long)inspections.createWorkOrderFromEvaluation(input).get("inspectionId");
        assertNull(evidence.read(id).serving());
        assertTrue(traceQueries.candidates(id).stream().anyMatch(r->((Number)r.get("runId")).longValue()==run));
        trace.linkReview(Ledger.FIELD,"bind",run,new Review(id,"核对同店同日同菜的原始凭据"));
        assertTrue(traceQueries.candidates(id).isEmpty());
        var serving=evidence.read(id).serving();
        assertEquals(run,serving.runId());
        return new Investigation(id,run,serving.lots().get(0).lotId(),
                db.queryForObject("SELECT lot_id FROM trace_receipt WHERE id=?",Long.class,other),receipt);
    }

    private Create filing(Investigation f) {
        var lots=List.of(f.lot());
        var preview=incidents.preview(Ledger.FIELD,lots,f.id());
        assertEquals(1L,((Map<?,?>)preview.get("scope")).get("confirmed"));
        return new Create(lots,"核查温控","供应商通知","复核组","按已登记的投料凭据调查",
                (String)preview.get("digest"),f.id());
    }

    private void act(long id,Action action,Long site,Evidence proof) {
        var row=incidents.detail(Ledger.FIELD,id,null);
        cases.change(Ledger.FIELD,id,"test-"+action,new Change(action,((Number)row.get("version")).intValue(),
                "已核对隔离测试凭据",site,null,(String)row.get("digest"),proof,null,null,null,8,null));
    }

    @Test
    @org.springframework.transaction.annotation.Transactional
    void linkedInspectionRetainsOpeningBasisThroughShopResponseAndClosure() {
        var f=restaurantInvestigation();
        revise(f.id(),"ACCURATE","HIGH_HAZARD");
        int notices=bulletins();
        double score=score();
        var body=filing(f);
        long id=cases.create(Ledger.FIELD,"start",body);
        assertEquals(id,cases.create(Ledger.FIELD,"start",body));
        var draft=incidents.detail(Ledger.FIELD,id,null);
        assertEquals("现场巡检",draft.get("origin"));
        assertEquals(false,draft.get("stale"));
        var link=(IncidentScope.InspectionLink)draft.get("inspection");
        assertEquals(f.run(),link.runId());
        assertEquals(f.id(),link.inspectionId());
        assertEquals(evidence.read(f.id()).reviews().get(0).reviewId(), link.reviewId());
        assertEquals("HIGH_HAZARD",link.level());
        assertTrue(((List<?>)draft.get("tasks")).isEmpty());
        act(id,Action.DISPATCH,null,null);
        UserContext.setCurrentUserRole("STALL_STAFF");
        UserContext.setCurrentStallId(1L);
        UserContext.setCurrentUserId(2L);
        assertFalse(incidents.detail(Ledger.FIELD,id,null).containsKey("inspection"));
        assertNull(evidence.read(f.id()).reviews().get(0).reviewId());
        act(id,Action.SIGN,1L,null);
        act(id,Action.SUBMIT,1L,new Evidence(List.of(new Count(f.receipt(),BigDecimal.valueOf(9),
                BigDecimal.valueOf(9),"")),List.of(),null));
        UserContext.clear();
        UserContext.setCurrentUserRole("ADMIN");
        UserContext.setCurrentUserId(1L);
        act(id,Action.APPROVE,1L,null);
        act(id,Action.CLOSE,null,null);
        assertEquals(score,score());
        assertEquals(notices,bulletins());
        revise(f.id(),"FALSE_POSITIVE","SAFE");
        var closed=incidents.detail(Ledger.FIELD,id,null);
        assertEquals("CLOSED",closed.get("state"));
        assertEquals(link,closed.get("inspection"));
    }

    @Test
    @org.springframework.transaction.annotation.Transactional
    void inspectionCannotPromoteMissingReviewEstimatedUseOrStaleDecision() {
        var f=restaurantInvestigation();
        assertThrows(IllegalArgumentException.class,()->filing(f));
        revise(f.id(),"ACCURATE","HIGH_HAZARD");
        assertThrows(IllegalArgumentException.class,()->incidents.preview(Ledger.FIELD,List.of(f.lot(),f.other()),f.id()));
        var body=filing(f);
        revise(f.id(),"ACCURATE","HIGH_HAZARD");
        assertThrows(IllegalArgumentException.class,()->cases.create(Ledger.FIELD,"stale-preview",body));
        long id=cases.create(Ledger.FIELD,"current",filing(f));
        revise(f.id(),"FALSE_POSITIVE","SAFE");
        assertThrows(IllegalArgumentException.class,()->act(id,Action.DISPATCH,null,null));
        assertTrue(((List<?>)incidents.detail(Ledger.FIELD,id,null).get("tasks")).isEmpty());
        assertThrows(IllegalArgumentException.class,()->filing(f));
        UserContext.setCurrentUserRole("STALL_STAFF");
        UserContext.setCurrentStallId(2L);
        assertThrows(com.campus.foodsurveillance.exception.AccessDeniedException.class,()->traceQueries.candidates(f.id()));
        assertThrows(com.campus.foodsurveillance.exception.AccessDeniedException.class,()->filing(f));
    }

    @Test
    @org.springframework.transaction.annotation.Transactional
    void inspectionLinkRejectsUnverifiedHistoryAndRevokedBindings() {
        var f=restaurantInvestigation();
        revise(f.id(),"ACCURATE","HIGH_HAZARD");
        var body=filing(f);
        trace.linkReview(Ledger.FIELD,"detach",f.run(),new Review(null,"供餐交接单待复查"));
        assertThrows(IllegalArgumentException.class,()->cases.create(Ledger.FIELD,"revoked",body));
        assertNull(evidence.read(f.id()).serving());
        assertFalse(traceQueries.candidates(f.id()).isEmpty());
        for (String invalid:List.of("{","{}","{\"model\":null}","{\"model\":\"InspectionRuleFallback\"}","{\"model\":\" \"}")) {
            db.update("UPDATE hazard_inspection_log SET inspection_evidence=? WHERE id=?",invalid,f.id());
            assertTrue(traceQueries.candidates(f.id()).isEmpty());
            assertThrows(IllegalArgumentException.class,()->trace.linkReview(Ledger.FIELD,"invalid-"+invalid.hashCode(),
                    f.run(),new Review(f.id(),"不能关联缺乏有效模型证据的记录")));
        }
    }

    @Test
    void sameRequestStaysBoundAfterReviewAndOnSiteRetryDoesNotRecompute() {
        var request = new StallInspectionWorkOrderDTO();
        request.setStallId(1L);
        request.setDishId(1L);
        request.setRequestId("onsite-replay");
        request.setViolationText("检查现场情况，复核前保留证据");
        when(engine.predictStallInspection(any())).thenReturn(prediction("HIGH_HAZARD", 89, 0.98));
        var first = inspections.createWorkOrderFromEvaluation(request);
        long id = (Long) first.get("inspectionId");
        revise(id, "FALSE_POSITIVE", "SAFE");
        var again = inspections.createWorkOrderFromEvaluation(request);
        assertEquals(id, again.get("inspectionId"));
        assertEquals("DISMISSED", again.get("inspectionStatus"));
        assertEquals("SAFE", again.get("mlPredictedLevel"));
        assertEquals(true, again.get("deduplicated"));
        org.mockito.Mockito.verify(engine, org.mockito.Mockito.times(1)).predictStallInspection(any());
    }

    @Test
    void failedNotificationRollsBackLogAndScoreIncludingBatch() {
        int before = count(), notices = bulletins();
        double initial = score();
        db.execute("CREATE TRIGGER test_failed_notice BEFORE INSERT ON early_warning_bulletin "
                + "FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='simulated bulletin failure'");
        try {
            assertThrows(RuntimeException.class, () -> inspections.inspectAndLog(input("fail", 36)));
            BatchRiskScanDTO batch = new BatchRiskScanDTO();
            batch.setStallId(1L);
            batch.setMaxDishes(1);
            batch.setRequestId("batch-fail");
            batch.setAutoCreateWorkOrders(true);
            batch.setStorageHours(3.0);
            batch.setEnvTemp(36.0);
            var result = governance.runScenarioBatchScan(batch);
            assertEquals(1, result.get("failedWorkOrders"));
            assertEquals(0, result.get("createdWorkOrders"));
            assertEquals(before, count());
            assertEquals(initial, score());
            assertEquals(notices, bulletins());
        } finally {
            db.execute("DROP TRIGGER test_failed_notice");
        }
    }

    private long reviewedFixture(String source, String snapshot, boolean agree) {
        String current = agree ? "HIGH_HAZARD" : "SAFE";
        db.update("""
                INSERT INTO hazard_inspection_log (dish_id,stall_id,inspection_source,inspection_evidence,
                    ml_confidence,ml_predicted_level,inspection_status) VALUES(1,1,?,?,0.96,?,'DISMISSED')
                """, source, snapshot, current);
        Long id = db.queryForObject("SELECT LAST_INSERT_ID()", Long.class);
        db.update("""
                INSERT INTO ai_review_feedback (inspection_id,dish_id,stall_id,ai_predicted_level,human_verdict,corrected_level)
                    VALUES (?,1,1,'HIGH_HAZARD',?,?)
                """, id, agree ? "ACCURATE" : "FALSE_POSITIVE", current);
        return id;
    }

    @Test
    @org.springframework.transaction.annotation.Transactional
    void feedbackCountsOnlyComparableSnapshotsAndNeverManufacturesPerfectResults() {
        // 本测试只允许在临时实例中运行，事务回滚后保留其他测试的夹具。
        db.update("UPDATE hazard_inspection_log SET inspection_source='DEMO' WHERE COALESCE(inspection_source,'') != 'DEMO'");
        String key = com.campus.foodsurveillance.service.impl.AiGovernanceServiceImpl.ANALYTICS_CACHE_PREFIX + ":ALL";
        try {
            analyticsCache.delete(key);
            var empty = governance.getBusinessAnalytics(null);
            assertNull(((Map<?, ?>) empty.get("rectificationFunnel")).get("closureRate"));
            var stats = (Map<?, ?>) empty.get("feedbackStats");
            assertEquals(0L, stats.get("totalReviewed"));
            assertNull(stats.get("acceptanceRate"));
            assertNull(stats.get("modelAgreementRate"));
            String snapshot = """
                    {"model":"FT-Transformer","predictedLevel":"HIGH_HAZARD","confidence":0.96,
                     "decision":{"schemaVersion":1,"modelVersion":"sha256:%s"}}
                    """.formatted("a".repeat(64));
            reviewedFixture("DEMO", snapshot, true);
            reviewedFixture("DISH", snapshot.replace("FT-Transformer","ToxicologyRuleFallback"), true);
            reviewedFixture("DISH", snapshot.replace("sha256:", "legacy:"), true);
            reviewedFixture("BATCH", snapshot.replace("HIGH_HAZARD", "SAFE"), true);
            reviewedFixture("ON_SITE", "{broken", true);
            reviewedFixture(null, null, true);
            sqlSession.clearCache(); // JDBC 夹具写入不经过当前事务的 MyBatis 一级缓存
            analyticsCache.delete(key);
            stats = (Map<?, ?>) governance.getBusinessAnalytics(null).get("feedbackStats");
            assertEquals(5L, stats.get("totalReviewed"));
            assertEquals(1L, stats.get("ruleReviewedCount"));
            assertEquals(4L, stats.get("unverifiedReviewedCount"));
            assertNull(stats.get("modelAgreementRate"));
            reviewedFixture("BATCH", snapshot, true);
            long id = reviewedFixture("ON_SITE", snapshot, false);
            sqlSession.clearCache(); // JDBC 夹具写入不经过当前事务的 MyBatis 一级缓存
            analyticsCache.delete(key);
            stats = (Map<?, ?>) governance.getBusinessAnalytics(null).get("feedbackStats");
            assertEquals(7L, stats.get("totalReviewed"));
            assertEquals(2L, stats.get("modelReviewedCount"));
            assertEquals(1L, stats.get("modelAgreementCount"));
            assertEquals(0.5, stats.get("modelAgreementRate"));
            assertEquals(1L, stats.get("falsePositiveCount"));
            db.update("UPDATE ai_review_feedback SET human_verdict='ACCURATE',corrected_level=ai_predicted_level WHERE inspection_id=?", id);
            sqlSession.clearCache(); // JDBC 夹具写入不经过当前事务的 MyBatis 一级缓存
            analyticsCache.delete(key);
            stats = (Map<?, ?>) governance.getBusinessAnalytics(null).get("feedbackStats");
            assertEquals(2L, stats.get("modelReviewedCount"));
            assertEquals(1.0, stats.get("modelAgreementRate"));
        } finally {
            analyticsCache.delete(key);
        }
    }

    @Test
    @org.springframework.transaction.annotation.Transactional
    void reviewPageCountsRespectAccessSearchAndStablePagination() throws Exception {
        db.update("UPDATE hazard_inspection_log SET inspection_source='DEMO' WHERE COALESCE(inspection_source,'') != 'DEMO'");
        reviewedFixture("DISH", "{broken", false);
        reviewedFixture("ON_SITE", "{\"model\":\"InspectionRuleFallback\"}", true);
        reviewedFixture("DEMO", null, true);
        db.update("""
                INSERT INTO hazard_inspection_log (dish_id,stall_id,inspection_source,inspection_status,ml_predicted_level)
                VALUES(1,1,'DISH','REVIEW_REQUIRED','SAFE'),(1,1,'DISH','REVIEW_REQUIRED','SAFE'),
                      (1,1,'BATCH','PENDING','HIGH_HAZARD'),(1,2,'DISH','REVIEW_REQUIRED','HIGH_HAZARD')
                """);
        var first = governance.getReviewQueuePage(1, 1, "CN", 1L, "REVIEW_REQUIRED", "番茄炒鸡蛋");
        assertEquals(2L, first.getTotal());
        var shortList = governance.getReviewQueue("CN", 1L, 1);
        assertEquals(1, shortList.size());
        assertEquals(first.getRecords().get(0).get("inspectionId"), shortList.get(0).get("inspectionId"));
        assertFalse(shortList.get(0).containsKey("hygieneScore"));
        var summary = first.getSummary();
        assertEquals(5L, summary.get("scopeTotal"));
        assertEquals(3L, summary.get("uncertainQueueCount"));
        assertEquals(2L, summary.get("reviewRequiredCount"));
        assertEquals(2L, summary.get("totalReviewed"));
        assertEquals(1L, summary.get("ruleReviewedCount"));
        assertEquals(1L, summary.get("unverifiedReviewedCount"));
        assertNull(summary.get("modelAgreementRate"));
        var last = governance.getReviewQueuePage(99, 1, "CN", 1L, "REVIEW_REQUIRED", "番茄炒鸡蛋");
        assertEquals(2L, last.getPage());
        assertNotEquals(first.getRecords().get(0).get("inspectionId"), last.getRecords().get(0).get("inspectionId"));
        for (var entry : Map.of("ACCURATE", 1, "CORRECTED", 1, "FALSE_POSITIVE", 1, "FALSE_NEGATIVE", 0,
                "REVIEWED", 2, "UNREVIEWED", 3, "REVIEW_REQUIRED", 2, "", 5).entrySet()) {
            var page = governance.getReviewQueuePage(1, 10, "CN", 1L, entry.getKey(), null);
            assertEquals(entry.getValue().intValue(), page.getRecords().size());
            assertEquals(page.getTotal(), page.getRecords().size());
            assertEquals(summary, page.getSummary());
        }
        assertEquals(0L, governance.getReviewQueuePage(1, 10, "US", 1L, null, null).getSummary().get("scopeTotal"));
        assertEquals(0L, governance.getReviewQueuePage(1, 10, "CN", 1L, null, "不存在xyz9876").getSummary().get("scopeTotal"));
        assertEquals(6L, governance.getReviewQueuePage(1, 10, "CN", null, null, null).getTotal());
        UserContext.setCurrentUserRole("STALL_STAFF");
        UserContext.setCurrentStallId(2L);
        var own = governance.getReviewQueue("CN", 1L, 20);
        assertEquals(1, own.size());
        assertEquals(2L, ((Number) own.get(0).get("stallId")).longValue());
        api.perform(get("/ai-governance/review-queue-page").param("stallId", "1"))
                .andExpect(status().isOk())
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.header()
                        .string("Cache-Control", "private, no-store"))
                .andExpect(jsonPath("$.data.summary.scopeTotal").value(1))
                .andExpect(jsonPath("$.data.summary.totalReviewed").value(0))
                .andExpect(jsonPath("$.data.records[0].stallId").value(2));
        UserContext.clear();
        UserContext.setCurrentUserRole("STALL_STAFF");
        assertTrue(governance.getReviewQueue(null, 1L, 50).isEmpty());
        assertEquals(0L, governance.getReviewQueuePage(1, 10, null, 1L, null, null).getSummary().get("scopeTotal"));
        UserContext.setCurrentUserRole("STUDENT");
        assertThrows(com.campus.foodsurveillance.exception.AccessDeniedException.class,
                () -> governance.getReviewQueuePage(1, 10, null, null, null, null));
        assertThrows(com.campus.foodsurveillance.exception.AccessDeniedException.class,
                () -> governance.getReviewQueue(null, null, null));
    }
}
