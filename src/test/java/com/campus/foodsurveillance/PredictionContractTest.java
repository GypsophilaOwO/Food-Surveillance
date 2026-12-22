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

    @Test void dishRouteIsNeverInferredFromTheRequestWhenReplyIsInvalid() {
        respond("dish/review", PREDICTION);
        respond("dish/review", PREDICTION.replaceFirst("\\{", "{\"routedDomain\":\"US\","));
        for (int i=0; i<2; i++) {
            assertNull(client.predictDish("","",List.of(),new MlFeatureVector(),false,0d,-5d,"","CN"));
        }
        server.verify();
    }
}
