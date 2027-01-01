package com.campus.foodsurveillance;

import com.campus.foodsurveillance.dto.StallInspectionCheckDTO;
import com.campus.foodsurveillance.ml.DlServiceClient;
import com.campus.foodsurveillance.ml.MlFeatureVector;
import com.campus.foodsurveillance.ml.MlInferenceEngine;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.content;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withBadRequest;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withServiceUnavailable;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

class PredictionContractTest {
    private static final String PREDICTION = """
            {"predictedLevel":"LOW_RISK","confidence":0.7001,"riskScore":34.2,
             "modelArchitecture":"model","modelVersion":"test-1","predictionSet":["LOW_RISK"],
             "needsHumanReview":false,
             "classProbabilities":{"SAFE":0.1,"LOW_RISK":0.7001,"MEDIUM_RISK":0.1,"HIGH_HAZARD":0.1}}
            """.strip();

    private final RestClient.Builder builder = RestClient.builder();
    private final MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
    private final RestClient http = builder.build();
    private final DlServiceClient client = new DlServiceClient(true, "http://unit.test", http, http);

    void respond(String path, String reply) {
        server.expect(requestTo("http://unit.test/predict/" + path)).andRespond(withSuccess(reply, MediaType.APPLICATION_JSON));
    }

    @Test void editedLabelSendsOnlyPackagingTextAndRejectsIncompletePredictions() {
        String url = "http://unit.test/predict/label-text/review";
        server.expect(requestTo(url)).andExpect(method(HttpMethod.POST))
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(content().string("{\"text\":\"配料：黄豆\"}"))
                .andRespond(withSuccess("{\"mlPrediction\":" + PREDICTION + "}", MediaType.APPLICATION_JSON));
        server.expect(requestTo(url)).andRespond(withSuccess("{}", MediaType.APPLICATION_JSON));
        server.expect(requestTo(url)).andRespond(withServiceUnavailable());
        assertNotNull(client.scanLabelText("配料：黄豆"));
        assertNull(client.scanLabelText("配料：黄豆"));
        assertNull(client.scanLabelText("配料：黄豆"));
        server.verify();
    }

    @Test void frontPhotoReturnsGuidanceOnlyAndCannotBecomeAHealthVerdict() {
        respond("ocr-label/review", """
            {"hasIngredientList":false,"packageVision":{"view":"front","category":"调味与酱料"},
             "personalHealthCheck":{"verdict":"SAFE"}}
            """);
        respond("label-text/review", """
            {"hasIngredientList":false,"packageVision":{"view":"label"}}
            """);
        var front = client.scanLabelImage(new byte[]{1}, "front.jpg");
        assertFalse(front.getHasIngredientList());
        assertEquals("调味与酱料", front.getPackageVision().get("category"));
        assertTrue(front.getDetectedIngredients().isEmpty());
        assertNull(front.getMlPrediction());
        assertNull(front.getPersonalHealthCheck());
        assertNull(client.scanLabelText("调味与酱料"));
        server.verify();
    }

    @Test void ocrDistinguishesRejectedImagesFromInferenceOutages() {
        var url = "http://unit.test/predict/ocr-label/review";
        server.expect(requestTo(url)).andExpect(method(HttpMethod.POST))
                .andExpect(content().contentTypeCompatibleWith(MediaType.MULTIPART_FORM_DATA))
                .andRespond(withBadRequest().contentType(MediaType.APPLICATION_JSON)
                        .body("{\"detail\":\"配料表模糊\"}"));
        server.expect(requestTo(url)).andRespond(withServiceUnavailable());
        var error = assertThrows(IllegalArgumentException.class,
                () -> client.scanLabelImage(new byte[]{1}, "label.png"));
        assertEquals("配料表模糊", error.getMessage());
        assertNull(client.scanLabelImage(new byte[]{1}, "label.png"));
        server.verify();
    }

    @Test void fourDecimalRoundingAndMatchingFoodDomainAreAccepted() {
        respond("inspection/review", PREDICTION);
        respond("dish/review", PREDICTION.replaceFirst("\\{", "{\"routedDomain\":\"CN\","));
        var incomplete = client.predictInspection(new StallInspectionCheckDTO());
        assertEquals("LOW_RISK", incomplete.getPredictedLevel());
        assertTrue(incomplete.getNeedsHumanReview());
        assertEquals(List.of("ADVICE_UNAVAILABLE"), incomplete.getReviewReasons());
        assertEquals("CN",client.predictDish("","",List.of(),new MlFeatureVector(),false,0d,-5d,"","CN").getRoutedDomain());
        server.verify();
    }

    @Test void malformedRepliesBecomeReviewOnlyRuleResults() {
        var cases=List.of(
            PREDICTION.replace("LOW_RISK","UNKNOWN"),
            PREDICTION.replace("34.2","101"),
            PREDICTION.replace("34.2","\"NaN\""),
            PREDICTION.replace("0.7001","0.9"),
            PREDICTION.replace("\"confidence\":0.7001","\"confidence\":0.1"),
            PREDICTION.replace("\"SAFE\":0.1","\"SAFE\":null"),
            PREDICTION.replace("\"SAFE\":0.1","\"SAFE\":-0.1").replace("\"HIGH_HAZARD\":0.1","\"HIGH_HAZARD\":0.3"),
            PREDICTION.replace("test-1",""),
            PREDICTION.replace("[\"LOW_RISK\"]","[\"LOW_RISK\",\"HIGH_HAZARD\"]"),
            PREDICTION.replace("false","null")
        );
        var dto = new StallInspectionCheckDTO();
        dto.setViolationText("样例检查记录");
        var engine = new MlInferenceEngine(client);
        for (String reply : cases) respond("inspection/review",reply);
        for (int i=0; i<cases.size();i++) {
            var fallback = engine.predictStallInspection(dto);
            assertEquals("inspection-rules/1",fallback.getModelVersion(), "case " + i);
            assertTrue(fallback.getNeedsHumanReview());
            assertNull(fallback.getConfidence());
            assertNull(fallback.getClassProbabilities());
        }
        server.verify();
    }

    @Test void disagreementCannotBeSuppressedByMissingReasonAndMalformedAdviceCannotBeDisplayed() {
        String advice = """
                "reviewAdvice":{"ftLevel":"SAFE","ftConfidence":0.89,"treeLevel":"LOW_RISK","treeConfidence":0.92,
                "evidenceQuality":"PRESENT","truncated":false,"ensembleLevel":"LOW_RISK","ensembleConfidence":0.7001,
                "calibrationId":"stack-nyc-v1","temperature":0.844388,"calibratedConfidence":0.78,
                "highRisk":{"policy":"inspection-guard-v1","ftHigh":0.05,"treeHigh":0.04,"floor":0.22,"topics":[]},
                "margin":0.6001,"marginFloor":0.15,"adjusted":false},
                """;
        var response = "{" + advice + PREDICTION.substring(1);
        respond("inspection/review", response);
        respond("inspection/review", response.replace("0.89", "1.9"));
        respond("inspection/review", response.replace("0.05,", "0.45,"));
        respond("inspection/review", response.replace("0.22,", "0.32,"));
        respond("inspection/review", response.replace("\"topics\":[]", "\"topics\":[\"SECRET\"]"));
        respond("inspection/review", response.replace("stack-nyc-v1", "unknown"));
        respond("inspection/review", response.replace("\"ensembleLevel\":\"LOW_RISK\"", "\"ensembleLevel\":\"SAFE\""));
        var dto = new StallInspectionCheckDTO();
        var first = client.predictInspection(dto);
        assertTrue(first.getNeedsHumanReview());
        assertEquals(List.of("MODEL_DISAGREEMENT"), first.getReviewReasons());
        assertEquals(.78, first.getReviewAdvice().calibratedConfidence());
        for (int i = 0; i < 6; i++) {
            var invalid = client.predictInspection(dto);
            assertTrue(invalid.getNeedsHumanReview());
            assertNull(invalid.getReviewAdvice());
            assertEquals(List.of("ADVICE_UNAVAILABLE"), invalid.getReviewReasons());
        }
        server.verify();
    }

    @Test void chineseEvidenceSurvivesOmittedReasonWithoutCountingTheSameObservationTwice() {
        String response = """
                {"reviewAdvice":{"ftLevel":"LOW_RISK","ftConfidence":0.99,"treeLevel":"LOW_RISK","treeConfidence":0.99,
                "evidenceQuality":"PRESENT","truncated":false,"ensembleLevel":"LOW_RISK","ensembleConfidence":0.7001,
                "calibrationId":"stack-nyc-v1","temperature":0.844388,"calibratedConfidence":0.97,
                "highRisk":{"policy":"inspection-guard-v2","ftHigh":0.001,"treeHigh":0.004,"floor":0.22,
                "topics":["CN_RAW_READY","CONTAMINATION"]},"margin":0.6001,"marginFloor":0.15,"adjusted":false},
                """ + PREDICTION.substring(1);
        respond("inspection/review", response);
        String contact = response.replace("CN_RAW_READY", "CN_CONTACT");
        respond("inspection/review", contact.replace("guard-v2", "guard-v3"));
        respond("inspection/review", contact.replace("guard-v2", "guard-v3")
                .replace("CN_CONTACT", "CN_MATERIAL"));
        respond("inspection/review", contact);
        respond("inspection/review", response.replace("guard-v2", "guard-v3"));
        respond("inspection/review", response.replace("guard-v2", "guard-v1"));
        respond("inspection/review", response.replace("CN_RAW_READY", "CN_UNKNOWN"));
        respond("inspection/review", response.replace("CN_RAW_READY", "TEMPERATURE"));
        respond("inspection/review", response.replace("CONTAMINATION", "CN_RAW_READY"));
        var dto = new StallInspectionCheckDTO();
        var scored = client.predictInspection(dto);
        assertTrue(scored.getNeedsHumanReview());
        assertEquals(List.of("CN_DIRECT_EVIDENCE"), scored.getReviewReasons());
        assertEquals(34.2, scored.getRiskScore().doubleValue());
        var extended = client.predictInspection(dto);
        assertTrue(extended.getNeedsHumanReview());
        assertEquals(List.of("CN_DIRECT_EVIDENCE"), extended.getReviewReasons());
        assertEquals(34.2, extended.getRiskScore().doubleValue());
        assertEquals(List.of("CN_DIRECT_EVIDENCE"), client.predictInspection(dto).getReviewReasons());
        for (int i = 0; i < 6; i++) {
            var invalid = client.predictInspection(dto);
            assertTrue(invalid.getNeedsHumanReview());
            assertNull(invalid.getReviewAdvice());
            assertEquals(List.of("ADVICE_UNAVAILABLE"), invalid.getReviewReasons());
        }
        server.verify();
    }

    @Test void chineseClassifierIsValidatedAndCannotSilentlyDropItsReview() {
        String response = """
                {"reviewAdvice":{"ftLevel":"LOW_RISK","ftConfidence":0.91,"treeLevel":"LOW_RISK","treeConfidence":0.91,
                "evidenceQuality":"PRESENT","truncated":false,"ensembleLevel":"LOW_RISK","ensembleConfidence":0.7001,
                "calibrationId":"stack-nyc-v1","temperature":0.844388,"calibratedConfidence":0.78,
                "highRisk":{"policy":"inspection-guard-v1","ftHigh":0.01,"treeHigh":0.02,"floor":0.22,"topics":[]},
                "chinese":{"version":"cn-evidence-v1","digest":"%s","problem":0.8,"priority":0.12,"originalChinese":false},
                "margin":0.6001,"marginFloor":0.15,"adjusted":false},
                """.formatted("a".repeat(64)) + PREDICTION.substring(1);
        respond("inspection/review", response);
        respond("inspection/review", response.replace("0.8,", "0.5,").replace("0.12,", "0.35,"));
        respond("inspection/review", response.replace("0.8,", "0.5,"));
        respond("inspection/review", response.replace("0.12,", "0.95,"));
        respond("inspection/review", response.replace("cn-evidence-v1", "unknown"));
        respond("inspection/review", response.replace("a".repeat(64), "broken"));
        respond("inspection/review", response.replace("originalChinese\":false", "originalChinese\":true"));
        var dto = new StallInspectionCheckDTO();
        for (int i = 0; i < 2; i++) {
            var scored = client.predictInspection(dto);
            assertEquals(List.of("CN_SEMANTIC_EVIDENCE"), scored.getReviewReasons());
            assertTrue(scored.getNeedsHumanReview());
            assertEquals(.7001, scored.getConfidence());
        }
        assertFalse(client.predictInspection(dto).getNeedsHumanReview());
        for (int i = 0; i < 4; i++) {
            var invalid = client.predictInspection(dto);
            assertNull(invalid.getReviewAdvice());
            assertEquals(List.of("ADVICE_UNAVAILABLE"), invalid.getReviewReasons());
        }
        server.verify();
    }

    @Test void correctedGradeRetainsOriginalVoteAndRequiresReview() {
        String response = """
                {"reviewAdvice":{"ftLevel":"LOW_RISK","ftConfidence":0.9,"treeLevel":"LOW_RISK","treeConfidence":0.8,
                "evidenceQuality":"PRESENT","truncated":false,"ensembleLevel":"LOW_RISK","ensembleConfidence":0.91,
                "highRisk":{"policy":"inspection-guard-v1","ftHigh":0.01,"treeHigh":0.02,"floor":0.22,"topics":[]},
                "chinese":{"version":"cn-evidence-v1","digest":"%s","problem":0.93,"priority":0.67,"originalChinese":false,
                "correction":{"version":"cn-boundary-v1","digest":"%s","support":0.95,"topics":["DATE"]}},
                "margin":0.85,"marginFloor":0.15,"adjusted":true},
                "predictedLevel":"MEDIUM_RISK","confidence":0.52,"riskScore":52,
                "modelArchitecture":"model","modelVersion":"test","predictionSet":["MEDIUM_RISK","LOW_RISK"],
                "needsHumanReview":true,
                "classProbabilities":{"SAFE":0.01,"LOW_RISK":0.46,"MEDIUM_RISK":0.52,"HIGH_HAZARD":0.01}}
                """.formatted("a".repeat(64), "b".repeat(64));
        respond("inspection/review", response);
        respond("inspection/review", response.replace("DATE", "bad"));
        respond("inspection/review", response.replace("0.95", "0.1"));
        respond("inspection/review", response.replace("0.67", "0.17"));
        respond("inspection/review", response.replace("\"MEDIUM_RISK\",\"LOW_RISK\"", "\"MEDIUM_RISK\""));
        respond("inspection/review", response.replace("PRESENT", "UNCERTAIN"));
        String scoped = response.replace("\"correction\":", """
                "exposure":{"policy":"cn-exposure-v1","active":["DATE"],"denied":["PESTS"]},"correction":
                """);
        respond("inspection/review", scoped);
        respond("inspection/review", scoped.replace("cn-exposure-v1", "bad"));
        respond("inspection/review", scoped.replace("\"active\":[\"DATE\"]", "\"active\":[\"REUSE\"]"));
        respond("inspection/review", scoped.replace("[\"PESTS\"]", "[\"bad\"]"));
        respond("inspection/review", scoped.replace("[\"PESTS\"]", "[\"DATE\",\"DATE\"]"));
        var dto = new StallInspectionCheckDTO();
        var corrected = client.predictInspection(dto);
        assertTrue(corrected.getNeedsHumanReview());
        assertTrue(corrected.getReviewAdvice().corrected());
        assertTrue(corrected.getReviewReasons().contains("CN_GRADE_CORRECTION"));
        for (int i = 0; i < 10; i++) {
            if (i == 5) {
                var mixed = client.predictInspection(dto);
                assertTrue(mixed.getReviewReasons().contains("CN_EXPOSURE_REVIEW"));
                assertEquals(List.of("PESTS"), mixed.getReviewAdvice().chinese().exposure().denied());
                continue;
            }
            var invalid = client.predictInspection(dto);
            assertTrue(invalid.getNeedsHumanReview());
            assertNull(invalid.getReviewAdvice());
            assertTrue(invalid.getReviewReasons().contains("ADVICE_UNAVAILABLE"));
        }
        server.verify();
    }

    @Test void dishRouteIsNeverInferredFromTheRequestWhenReplyIsInvalid() {
        respond("dish/review", PREDICTION);
        respond("dish/review", PREDICTION.replaceFirst("\\{", "{\"routedDomain\":\"US\","));
        for (int i=0; i<2; i++) {
            assertNull(client.predictDish("","",List.of(),new MlFeatureVector(),false,0d,-5d,"","CN"));
        }
        server.verify();
    }
}
