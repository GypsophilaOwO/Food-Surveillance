package com.campus.foodsurveillance;

import com.campus.foodsurveillance.dto.StallInspectionCheckDTO;
import com.campus.foodsurveillance.ml.DlServiceClient;
import com.campus.foodsurveillance.ml.MlFeatureVector;
import com.campus.foodsurveillance.ml.MlInferenceEngine;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestTemplate;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

class PredictionContractTest {
    private static final String PREDICTION = """
            {"predictedLevel":"LOW_RISK","confidence":0.7001,"riskScore":34.2,
             "modelArchitecture":"model","modelVersion":"test-1","predictionSet":["LOW_RISK"],
             "needsHumanReview":false,
             "classProbabilities":{"SAFE":0.1,"LOW_RISK":0.7001,"MEDIUM_RISK":0.1,"HIGH_HAZARD":0.1}}
            """.strip();

    private final DlServiceClient client = new DlServiceClient(true, "http://unit.test", 500);
    private final MockRestServiceServer server = MockRestServiceServer.bindTo(
            (RestTemplate) ReflectionTestUtils.getField(client,"restTemplate")).build();

    void respond(String path, String reply) {
        server.expect(requestTo("http://unit.test/predict/" + path)).andRespond(withSuccess(reply, MediaType.APPLICATION_JSON));
    }

    @Test void fourDecimalRoundingAndMatchingFoodDomainAreAccepted() {
        respond("inspection", PREDICTION);
        respond("dish", PREDICTION.replaceFirst("\\{", "{\"routedDomain\":\"CN\","));
        assertEquals("LOW_RISK", client.predictInspection(new StallInspectionCheckDTO()).getPredictedLevel());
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
        for (String reply : cases) respond("inspection",reply);
        for (int i=0; i<cases.size();i++) {
            var fallback = engine.predictStallInspection(dto);
            assertEquals("inspection-rules/1",fallback.getModelVersion(), "case " + i);
            assertTrue(fallback.getNeedsHumanReview());
            assertNull(fallback.getConfidence());
            assertNull(fallback.getClassProbabilities());
        }
        server.verify();
    }

    @Test void dishRouteIsNeverInferredFromTheRequestWhenReplyIsInvalid() {
        respond("dish", PREDICTION);
        respond("dish", PREDICTION.replaceFirst("\\{", "{\"routedDomain\":\"US\","));
        for (int i=0; i<2; i++) {
            assertNull(client.predictDish("","",List.of(),new MlFeatureVector(),false,0d,-5d,"","CN"));
        }
        server.verify();
    }
}
