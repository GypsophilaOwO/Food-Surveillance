package com.campus.foodsurveillance;

import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.controller.AiGovernanceController;
import com.campus.foodsurveillance.controller.MlInspectionController;
import com.campus.foodsurveillance.controller.PersonalWarningController;
import com.campus.foodsurveillance.exception.GlobalExceptionHandler;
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
import com.campus.foodsurveillance.vo.DishSafetyReportVO;
import com.campus.foodsurveillance.vo.MlPredictionResultVO;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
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
    @Autowired MlInspectionService inspections;
    @Autowired AiGovernanceService governance;
    @Autowired PersonalWarningService warnings;
    @Autowired TraceService trace;
    @Autowired TraceQueries traceQueries;
    @MockBean MlInferenceEngine engine;
    private MockMvc api;

    @BeforeEach
    void onlyRunOnDisposableInstance() throws Exception {
        Path expected = Path.of(System.getenv("FOOD_TEST_MYSQL_DIR")).toRealPath();
        assertTrue(expected.getParent().getFileName().toString().startsWith("food-demo-"));
        assertEquals(expected, Path.of(db.queryForObject("SELECT @@datadir", String.class)).toRealPath());
        UserContext.setCurrentUserRole("ADMIN");
        UserContext.setCurrentUserId(1L);
        api = MockMvcBuilders.standaloneSetup(new MlInspectionController(inspections),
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

    private void revise(long id, String verdict, String corrected) {
        var review = new AiReviewSubmitDTO();
        review.setInspectionId(id);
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
            assertThrows(IllegalArgumentException.class, () -> revise(id, "ACCURATE", "SAFE"));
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
        assertThrows(IllegalArgumentException.class, () -> revise(id, "FALSE_POSITIVE", "SAFE"));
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
                .andExpect(jsonPath("$.data.records[0].inspectionEvidence").isNotEmpty());
        api.perform(get("/ml-inspection/overview-stats"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.demoInspectionCount").value(2400))
                .andExpect(jsonPath("$.data.reviewRequiredCount").isNumber());
        api.perform(get("/ai-governance/analytics").param("dataDomain", "CN"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.rectificationFunnel.reviewRequiredCount").isNumber());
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
        var review = new AiReviewSubmitDTO();
        review.setInspectionId(report.getInspectionId());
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
        var review = new AiReviewSubmitDTO();
        review.setInspectionId((Long) item.get("inspectionId"));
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
}
