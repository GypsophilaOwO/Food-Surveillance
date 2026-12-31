package com.campus.foodsurveillance;

import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.dto.StallInspectionCheckDTO;
import com.campus.foodsurveillance.ml.MlInferenceEngine;
import com.campus.foodsurveillance.model.UserHealthProfile;
import com.campus.foodsurveillance.service.UserHealthProfileService;
import com.campus.foodsurveillance.service.FileStorageService;
import com.campus.foodsurveillance.service.impl.CrossHazardDetectionServiceImpl;
import com.campus.foodsurveillance.vo.OcrScanResultVO;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.mock.web.MockMultipartFile;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.util.List;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class AssertionReliabilityTest {
    @AfterEach
    void cleanup() { UserContext.clear(); }

    @ParameterizedTest
    @ValueSource(strings = {"", "   ", "N/A", "暂无描述", "No violations recorded during routine inspection."})
    void missingDescriptionNeverBecomesAnOfflineSafetyVerdict(String text) {
        var input = new StallInspectionCheckDTO();
        input.setViolationText(text);
        assertThrows(IllegalArgumentException.class, () -> new MlInferenceEngine().predictStallInspection(input));
    }

    @ParameterizedTest
    @ValueSource(strings = {"未发现交叉污染", "冷藏温控合格", "未发现鼠迹，无交叉污染，冷藏合格",
            "No cross contamination", "No evidence of mice"})
    void negatedInspectionDoesNotTriggerAction(String text) {
        var input = new StallInspectionCheckDTO();
        input.setViolationText(text);
        var result = new MlInferenceEngine().predictStallInspection(input);
        assertEquals("SAFE", result.getPredictedLevel());
        assertTrue(result.getNeedsHumanReview());
        assertNull(result.getConfidence());
    }

    @ParameterizedTest
    @ValueSource(strings = {"未发现交叉污染，但发现蟑螂", "冷藏温控合格，存在交叉污染",
            "No contamination, but mice present"})
    void negativeClauseDoesNotCancelLaterViolation(String text) {
        var input = new StallInspectionCheckDTO();
        input.setViolationText(text);
        assertEquals("HIGH_HAZARD", new MlInferenceEngine().predictStallInspection(input).getPredictedLevel());
    }

    private Map<String, Object> evaluate(OcrScanResultVO ocr) {
        return evaluate(ocr, UserHealthProfile.builder().allergens("花生").build());
    }

    private Map<String, Object> evaluate(OcrScanResultVO ocr, UserHealthProfile profile) {
        UserContext.setCurrentUserId(1L);
        var profiles = mock(UserHealthProfileService.class);
        when(profiles.getByUserId(1L)).thenReturn(profile);
        var service = new CrossHazardDetectionServiceImpl(null, null, null, null, null, null, null, null, null, profiles, null);
        service.enrichOcrWithAuthorityAndPersonalProfile(ocr);
        return ocr.getPersonalHealthCheck();
    }

    @ParameterizedTest
    @ValueSource(strings = {"生牛乳", "脱脂乳粉", "酪蛋白酸钠", "乳清蛋白"})
    void milkProteinsAreNotEggs(String ingredient) {
        var data = OcrScanResultVO.builder().hasIngredientList(true)
                .detectedIngredients(List.of(ingredient, "大豆蛋白", "乳化剂")).build();
        var check = evaluate(data, UserHealthProfile.builder().allergens("牛奶,鸡蛋").build());
        assertEquals("AVOID", check.get("verdict"));
        var hits = (List<?>) check.get("matchedUserAllergens");
        assertEquals(1, hits.size());
        assertTrue(hits.get(0).toString().contains("牛奶"));
    }

    @Test
    void missingSugarAndSodiumAreNotZerosAndSaltIsNotAQuantity() {
        var profile = UserHealthProfile.builder().chronicConditions("高血压,糖尿病").build();
        var data = OcrScanResultVO.builder().hasIngredientList(true).detectedIngredients(List.of("水"))
                .extractedNutrition(Map.of("carbohydrates100g", 30.0)).build();
        var check = evaluate(data, profile);
        assertEquals("CAUTION", check.get("verdict"));
        assertEquals(2, ((List<?>)check.get("matchedUserChronicRisks")).size());
        data.setExtractedNutrition(Map.of("sodium100g", 0.0, "sugars100g", 0.0));
        assertEquals(List.of(), evaluate(data, profile).get("matchedUserChronicRisks"));
        data.setDetectedIngredients(List.of("水", "食用盐"));
        data.setExtractedNutrition(null);
        assertFalse(evaluate(data, profile).get("matchedUserChronicRisks").toString().contains("偏高"));
    }

    @Test
    void possibleTraceIsNotAConfirmedIngredientEvenWithLegacyPayload() {
        var ocr = OcrScanResultVO.builder().detectedIngredients(List.of("燕麦", "蜂蜜", "花生"))
                .extractedText("配料：燕麦、蜂蜜。可能含有花生。")
                .matchedAllergenHints(List.of("花生(微量/共线)"))
                .mayContainAllergens(List.of("花生")).build();
        var result = evaluate(ocr);
        assertEquals("CAUTION", result.get("verdict"));
        assertEquals(List.of(), result.get("matchedUserAllergens"));
        assertEquals(1, ((List<?>) result.get("matchedMayContainAllergens")).size());
        ocr.setMatchedAllergenHints(List.of());
        ocr.setDetectedIngredients(List.of("燕麦", "蜂蜜"));
        ocr.setNegatedAllergens(List.of("花生"));
        ocr.setMayContainClaims(List.of("生产线也加工花生"));
        assertEquals("CAUTION", evaluate(ocr).get("verdict"));
    }

    @Test
    void aPreferenceAloneDoesNotGrantClearanceOrAskForDuplicateEnrollment() {
        var label = OcrScanResultVO.builder().hasIngredientList(true).detectedIngredients(List.of("花生")).build();
        assertEquals("NO_PROFILE", evaluate(label, null).get("verdict"));
        var saved = UserHealthProfile.builder().dietaryPreference("少油").allergens("无").currentMedications("NONE").build();
        var result = evaluate(label, saved);
        assertEquals(true, result.get("hasProfile"));
        assertEquals("NO_RISK_ITEMS", result.get("verdict"));
        saved.setAllergens("无，花生");
        assertEquals("AVOID", evaluate(label, saved).get("verdict"));
    }

    @Test
    void foreignLanguageWithoutMatchesStillRequiresLabelReview() {
        var ocr = OcrScanResultVO.builder().hasIngredientList(true)
                .detectedIngredients(List.of("eau", "sucre")).build();
        assertEquals("CAUTION", evaluate(ocr).get("verdict"));
        assertTrue(evaluate(ocr).get("summary").toString().contains("外文"));
    }

    @Test
    void incompleteLabelCannotReceivePersonalClearance() {
        var ocr = OcrScanResultVO.builder().hasIngredientList(false)
                .detectedIngredients(List.of("食品名称", "燕麦饼干", "净含量", "100克")).build();
        assertEquals("CAUTION", evaluate(ocr).get("verdict"));
    }

    @Test
    void traceWithoutSeparateClaimIsNotConfirmed() {
        var ocr = OcrScanResultVO.builder().hasIngredientList(true)
                .detectedIngredients(List.of("燕麦", "微量花生")).mayContainClaims(List.of())
                .mayContainAllergens(List.of("花生")).build();
        assertEquals("CAUTION", evaluate(ocr).get("verdict"));
        assertEquals(List.of(), ocr.getPersonalHealthCheck().get("matchedUserAllergens"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"无违规，冷藏温度12℃", "未发现交叉污染，但冷藏设备故障", "检查合格，但库房有积水"})
    void offlineMixedInspectionNeedsReview(String text) {
        var input = new StallInspectionCheckDTO();
        input.setViolationText(text);
        var report = new MlInferenceEngine().predictStallInspection(input);
        assertEquals("MEDIUM_RISK", report.getPredictedLevel());
        assertTrue(report.getNeedsHumanReview());
    }

    @ParameterizedTest
    @ValueSource(strings = {"png", "jpg", "gif"})
    void imageDimensionsRespectTheSameLimitForStorageAndOcr(String format, @TempDir Path directory) throws Exception {
        var storage = new FileStorageService(directory.toString());
        for (int extra : new int[]{0, 1}) {
            int width = FileStorageService.MAX_IMAGE_DIMENSION + extra;
            var out = new ByteArrayOutputStream();
            assertTrue(ImageIO.write(new BufferedImage(width, 1, BufferedImage.TYPE_INT_RGB), format, out));
            var file = new MockMultipartFile("file", "label." + format, null, out.toByteArray());
            if (extra == 0) {
                assertArrayEquals(out.toByteArray(), storage.validateForAnalysis(file).bytes());
            } else {
                assertTrue(assertThrows(IllegalArgumentException.class, () -> storage.validateAndStoreImage(file))
                        .getMessage().contains("分辨率"));
                assertThrows(IllegalArgumentException.class, () -> storage.validateForAnalysis(file));
            }
        }
        try (var files = Files.list(directory)) {
            assertEquals(0, files.count());
        }
    }

    @Test
    void ocrFailureCleansOnlyItsOwnImageUnderConfiguredDirectory(@TempDir Path directory) throws Exception {
        var storage = new FileStorageService(directory.toString());
        var existing = Files.writeString(directory.resolve("existing.txt"), "unrelated");
        var output = new java.io.ByteArrayOutputStream();
        javax.imageio.ImageIO.write(new java.awt.image.BufferedImage(20, 20, java.awt.image.BufferedImage.TYPE_INT_RGB), "png", output);
        var file = new MockMultipartFile("file", "label.png", "image/png", output.toByteArray());
        var engine = mock(MlInferenceEngine.class);
        when(engine.scanFoodLabelImage(any(), anyString())).thenReturn(null).thenThrow(new IllegalArgumentException("未识别到文字"));
        var service = new CrossHazardDetectionServiceImpl(null, null, null, null, null, engine, storage);
        assertThrows(RuntimeException.class, () -> service.scanLabelImage(file));
        assertThrows(IllegalArgumentException.class, () -> service.scanLabelImage(file));
        try (var files = Files.list(directory)) {
            assertEquals(List.of(existing), files.toList());
        }
    }

    @Test
    void explicitIngredientAndNegatedTextStayDistinct() {
        var ocr = OcrScanResultVO.builder().detectedIngredients(List.of("蜂蜜")).extractedText("蜂蜜，不含花生")
                .negatedAllergens(List.of("花生")).build();
        assertEquals("SAFE", evaluate(ocr).get("verdict"));
        ocr.setMatchedAllergenHints(List.of("花生"));
        ocr.setDetectedIngredients(List.of("蜂蜜", "花生"));
        ocr.setMayContainClaims(List.of("可能含花生"));
        assertEquals("AVOID", evaluate(ocr).get("verdict"));
    }
}
