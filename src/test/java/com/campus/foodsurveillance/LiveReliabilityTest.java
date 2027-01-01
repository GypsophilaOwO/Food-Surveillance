package com.campus.foodsurveillance;

import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.dto.DishCheckDTO;
import com.campus.foodsurveillance.dto.StallInspectionCheckDTO;
import com.campus.foodsurveillance.dto.StallInspectionWorkOrderDTO;
import com.campus.foodsurveillance.service.CrossHazardDetectionService;
import com.campus.foodsurveillance.service.MlInspectionService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;

import javax.imageio.ImageIO;
import java.awt.Color;
import java.awt.Font;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.nio.file.Path;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

/** 只在 scripts/test_demo_import.py 启动的可丢弃数据库和本机模型服务中执行。 */
@SpringBootTest
@EnabledIfEnvironmentVariable(named = "FOOD_TEST_MYSQL_DIR", matches = ".+")
@EnabledIfEnvironmentVariable(named = "TEST_LIVE_MODELS", matches = "1")
class LiveReliabilityTest {
    @Autowired JdbcTemplate db;
    @Autowired MlInspectionService inspections;
    @Autowired CrossHazardDetectionService detection;

    @BeforeEach
    void checkInstance() throws Exception {
        Path expected = Path.of(System.getenv("FOOD_TEST_MYSQL_DIR")).toRealPath();
        assertTrue(expected.getParent().getFileName().toString().startsWith("food-demo-"));
        assertEquals(expected, Path.of(db.queryForObject("SELECT @@datadir", String.class)).toRealPath());
        assertTrue(System.getenv("DL_BASE_URL").startsWith("http://127.0.0.1:"));
        UserContext.setCurrentUserRole("ADMIN");
        UserContext.setCurrentUserId(1L);
    }

    @AfterEach void clear() { UserContext.clear(); }

    @Test
    void liveMixedRemarkMustWaitBeforeAnyPenaltyOrBulletin() {
        var stall = new StallInspectionCheckDTO();
        stall.setStallId(1L);
        stall.setDishName("番茄炒鸡蛋");
        stall.setViolationText("未发现交叉污染，但冷藏设备故障");
        var result = inspections.evaluateStallInspection(stall);
        assertFalse(result.getModelArchitecture().contains("Fallback"));
        assertNotNull(result.getReviewAdvice());
        assertNotNull(result.getReviewAdvice().ftLevel());
        assertNotNull(result.getReviewAdvice().treeLevel());
        assertNotNull(result.getReviewConfidenceFloor());
        assertTrue(result.getNeedsHumanReview());
        String score = "SELECT hygiene_score FROM canteen_stall WHERE id=1";
        String alerts = "SELECT COUNT(*) FROM early_warning_bulletin";
        double before = db.queryForObject(score, Double.class);
        int notices = db.queryForObject(alerts, Integer.class);
        var request = new StallInspectionWorkOrderDTO();
        request.setStallId(1L);
        request.setDishId(1L);
        request.setEvaluation(stall);
        request.setRequestId("live-review");
        var receipt = inspections.createWorkOrderFromEvaluation(request);
        assertEquals("REVIEW_REQUIRED", receipt.get("inspectionStatus"));
        assertEquals(before, db.queryForObject(score, Double.class));
        assertEquals(notices, db.queryForObject(alerts, Integer.class));
    }

    @Test
    void realReportRoundTripsAcrossRetry() {
        var input = new DishCheckDTO();
        input.setDishId(1L);
        input.setCurrentStorageHours(1.5);
        input.setCurrentEnvTemp(25.0);
        input.setRequestId("live-snapshot");
        var fresh = inspections.inspectAndLog(input);
        assertFalse(fresh.getMlPrediction().getModelArchitecture().contains("Fallback"));
        assertEquals("food-ensemble-v1", fresh.getMlPrediction().getReviewAdvice().calibrationId());
        var retry = inspections.inspectAndLog(input);
        assertTrue(retry.getDeduplicated());
        assertEquals(fresh.getInspectionId(), retry.getInspectionId());
        assertEquals(fresh.getOverallSuggestion(), retry.getOverallSuggestion());
        assertEquals(fresh.getMlPrediction(), retry.getMlPrediction());
    }

    @Test
    void consumerCanCheckEditedPackageTextWithoutCreatingAnImage() {
        UserContext.setCurrentUserRole("STUDENT");
        UserContext.setCurrentUserId(2L);
        var scanned = detection.scanLabelText("配料表：无乳糖牛奶、白砂糖。可能含有花生。");
        assertNull(scanned.getImageUrl());
        assertTrue(scanned.getMatchedAllergenHints().contains("牛奶/乳制品"));
        assertTrue(scanned.getMayContainAllergens().contains("花生"));
        assertEquals("food-ensemble-v1", scanned.getMlPrediction().getReviewAdvice().calibrationId());
        assertFalse(((List<?>) scanned.getPersonalHealthCheck().get("matchedMayContainAllergens")).isEmpty());
        var corrected = detection.scanLabelText("配料表：水、花生。");
        assertEquals("AVOID", corrected.getPersonalHealthCheck().get("verdict"));
        assertThrows(IllegalArgumentException.class, () -> detection.scanLabelText("食品名称：牛奶"));
    }

    @Test
    void importedLabelDistinguishesListedAndTracePeanuts() {
        UserContext.setCurrentUserRole("STUDENT");
        UserContext.setCurrentUserId(2L);
        var listed = detection.scanLabelText("Ingredients : Huile de soja, navet assaisonne, piment, cacahuete.");
        assertTrue(listed.getMatchedAllergenHints().containsAll(List.of("大豆制品", "花生")));
        assertEquals("AVOID", listed.getPersonalHealthCheck().get("verdict"));
        var trace = detection.scanLabelText("Ingrédients : sucre. Peut contenir des arachides.");
        assertEquals("CAUTION", trace.getPersonalHealthCheck().get("verdict"));
        assertEquals(List.of(), trace.getPersonalHealthCheck().get("matchedUserAllergens"));
        assertFalse(((List<?>) trace.getPersonalHealthCheck().get("matchedMayContainAllergens")).isEmpty());
    }

    @Test
    void labelImageKeepsSharedEquipmentOutOfRecipeAndRequiresIngredients() throws Exception {
        UserContext.setCurrentUserRole("STUDENT");
        UserContext.setCurrentUserId(2L);
        var scan = detection.scanLabelImage(label("配料：燕麦、蜂蜜、白砂糖", "本品与花生共用生产线。"));
        assertTrue(scan.getHasIngredientList());
        assertEquals("food-ensemble-v1", scan.getMlPrediction().getReviewAdvice().calibrationId());
        assertTrue(scan.getMayContainAllergens().contains("花生"));
        assertFalse(scan.getDetectedIngredients().stream().anyMatch(s -> s.contains("花生")));
        assertEquals("CAUTION", scan.getPersonalHealthCheck().get("verdict"));
        assertEquals(List.of(), scan.getPersonalHealthCheck().get("matchedUserAllergens"));
        assertFalse(((List<?>) scan.getPersonalHealthCheck().get("matchedMayContainAllergens")).isEmpty());
        var missing = label("食品名称：燕麦饼干", "净含量：100克");
        if ("required".equals(System.getenv("DL_PACKAGE_VISION"))) {
            assertEquals("2.7.0", scan.getPackageVision().get("version"));
            var front = detection.scanPackagePhoto(missing);
            assertFalse(front.getHasIngredientList());
            assertNotNull(front.getPackageVision());
            assertNull(front.getMlPrediction());
            assertNull(front.getPersonalHealthCheck());
        }
        var error = assertThrows(IllegalArgumentException.class, () -> detection.scanLabelImage(missing));
        assertTrue(error.getMessage().contains("补拍"), error.getMessage());
    }

    private MockMultipartFile label(String line1, String line2) throws Exception {
        var image = new BufferedImage(800, 185, BufferedImage.TYPE_INT_RGB);
        var g = image.createGraphics();
        try {
            g.setColor(Color.WHITE);
            g.fillRect(0, 0, 800, 185);
            g.setColor(Color.BLACK);
            g.setFont(new Font(Font.SANS_SERIF, Font.PLAIN, 32));
            g.drawString(line1, 25, 58);
            g.drawString(line2, 25, 128);
        } finally {
            g.dispose();
        }
        var bytes = new ByteArrayOutputStream();
        ImageIO.write(image, "png", bytes);
        return new MockMultipartFile("file", "test.png", "image/png", bytes.toByteArray());
    }
}
