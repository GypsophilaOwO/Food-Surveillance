package com.campus.foodsurveillance;

import com.campus.foodsurveillance.dto.PersonalCheckDTO;
import com.campus.foodsurveillance.exception.ResourceNotFoundException;
import com.campus.foodsurveillance.mapper.FoodDishMapper;
import com.campus.foodsurveillance.mapper.FoodIngredientMapper;
import com.campus.foodsurveillance.mapper.PersonalWarningLogMapper;
import com.campus.foodsurveillance.mapper.UserMapper;
import com.campus.foodsurveillance.ml.MlInferenceEngine;
import com.campus.foodsurveillance.model.DishIngredientRelation;
import com.campus.foodsurveillance.model.FoodDish;
import com.campus.foodsurveillance.model.FoodIngredient;
import com.campus.foodsurveillance.model.PersonalWarningLog;
import com.campus.foodsurveillance.model.User;
import com.campus.foodsurveillance.model.UserHealthProfile;
import com.campus.foodsurveillance.service.CrossHazardDetectionService;
import com.campus.foodsurveillance.service.DishIngredientRelationService;
import com.campus.foodsurveillance.service.UserHealthProfileService;
import com.campus.foodsurveillance.service.impl.PersonalWarningServiceImpl;
import com.campus.foodsurveillance.vo.MlPredictionResultVO;
import com.campus.foodsurveillance.vo.PersonalWarningResultVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class PersonalWarningReliabilityTest {
    private final FoodDishMapper dishes = mock(FoodDishMapper.class);
    private final FoodIngredientMapper ingredients = mock(FoodIngredientMapper.class);
    private final DishIngredientRelationService recipes = mock(DishIngredientRelationService.class);
    private final UserHealthProfileService profiles = mock(UserHealthProfileService.class);
    private final PersonalWarningLogMapper history = mock(PersonalWarningLogMapper.class);
    private final MlPredictionResultVO prediction = MlPredictionResultVO.builder()
            .predictedLevel("SAFE").riskScore(10.0).needsHumanReview(false).build();
    private final PersonalCheckDTO request = new PersonalCheckDTO();
    private final FoodDish packaged = FoodDish.builder().id(1L).dataDomain("CN")
            .dishName("燕麦饼").cookingMethod("预包装即食").category("预制即食")
            .energyKcal(BigDecimal.valueOf(180)).sugarG(BigDecimal.ZERO).sodiumMg(BigDecimal.valueOf(820))
            .proteinG(BigDecimal.valueOf(4)).fatG(BigDecimal.ONE).build();
    private PersonalWarningServiceImpl service;

    @BeforeEach
    void setup() {
        UserMapper users = mock(UserMapper.class);
        MlInferenceEngine engine = mock(MlInferenceEngine.class);
        service = new PersonalWarningServiceImpl(users, profiles, dishes, ingredients, recipes,
                mock(CrossHazardDetectionService.class), engine);
        ReflectionTestUtils.setField(service, "baseMapper", history);
        when(users.selectById(10L)).thenReturn(User.builder().id(10L).username("test").build());
        when(profiles.getByUserId(10L)).thenReturn(UserHealthProfile.builder().userId(10L).allergens("花生").build());
        when(dishes.selectBatchIds(anyList())).thenReturn(List.of(packaged));
        when(recipes.getByDishId(1L)).thenReturn(List.of(
                DishIngredientRelation.builder().dishId(1L).ingredientId(11L).build()));
        when(ingredients.selectBatchIds(anyList())).thenReturn(List.of(
                FoodIngredient.builder().id(11L).name("燕麦").build()));
        when(engine.predictDish(any(), any(), any(), any(), anyBoolean(), any(), any(), any(), any())).thenReturn(prediction);
        when(history.insert(any(PersonalWarningLog.class))).thenReturn(1);
        request.setUserId(10L);
        request.setDishIds(List.of(1L));
    }

    @Test
    void noProfileDoesNotClaimPersonalClearance() {
        when(profiles.getByUserId(10L)).thenReturn(null);
        var result = service.evaluatePersonalWarning(request);
        assertReview(result, "通用检查");
        assertEquals(1, result.getCheckedDishCount());
    }

    @Test
    void missingDishesAreExcludedFromChecksAndInvalidateAllTotals() {
        request.setDishIds(List.of(1L, 9L, 1L));
        var result = service.evaluatePersonalWarning(request);
        assertReview(result, "9");
        assertEquals(2, result.getRequestedDishCount());
        assertEquals(1, result.getCheckedDishCount());
        assertNull(result.getMealNutritionSummary().get("totalKcal"));
        verify(recipes, never()).getByDishId(9L);
        when(dishes.selectBatchIds(anyList())).thenReturn(List.of());
        assertThrows(ResourceNotFoundException.class, () -> service.evaluatePersonalWarning(request));
    }

    @Test
    void dishReturnedForApprovalInvalidatesOldCart() {
        packaged.setStatus(2);
        assertReview(service.evaluatePersonalWarning(request), "待审");
    }

    @Test
    void missingRecipeOrDeletedIngredientNeedsReview() {
        when(ingredients.selectBatchIds(anyList())).thenReturn(List.of());
        var result = service.evaluatePersonalWarning(request);
        assertReview(result, "燕麦饼");
        assertEquals(0, result.getCheckedDishCount());
        when(recipes.getByDishId(1L)).thenReturn(List.of());
        assertReview(service.evaluatePersonalWarning(request), "配方");
    }

    @Test
    void uncertainOrOfflineEvaluationNeedsReview() {
        prediction.setNeedsHumanReview(true);
        assertReview(service.evaluatePersonalWarning(request), "不确定");
        prediction.setNeedsHumanReview(false);
        prediction.setModelArchitecture("ToxicologyRuleFallback");
        assertReview(service.evaluatePersonalWarning(request), "本地规则");
    }

    @Test
    void suspectedPersonalAllergenRequiresReviewWithoutClaimingRecipeMatch() {
        prediction.setPredictedAllergens(Map.of("花生", 0.91));
        var result = service.evaluatePersonalWarning(request);
        assertReview(result, "花生");
        assertTrue(result.getMatchedAllergens().isEmpty());
    }

    @Test
    void redFlagRemainsVisibleOnIncompleteMealAndFailedHistoryWrite() {
        request.setDishIds(List.of(1L, 9L));
        when(ingredients.selectBatchIds(anyList())).thenReturn(List.of(
                FoodIngredient.builder().id(11L).name("花生").build()));
        when(history.insert(any(PersonalWarningLog.class))).thenThrow(new IllegalStateException("write failed"));
        var result = service.evaluatePersonalWarning(request);
        assertEquals("RED_DANGER", result.getWarningLevel());
        assertFalse(result.getReviewReasons().isEmpty());
        assertFalse(result.isHistorySaved());
        assertFalse(result.getMatchedAllergens().isEmpty());
    }

    @Test
    void packagingAndExplicitGramsOverrideDomainDefaults() {
        var result = service.evaluatePersonalWarning(request);
        assertTrue(result.isHistorySaved());
        assertEquals("GREEN_SAFE", result.getWarningLevel());
        assertFalse(result.getWarningBadge().contains("安全"));
        assertEquals(820.0, ((Number) result.getMealNutritionSummary().get("totalSodiumMg")).doubleValue());
        assertEquals(0, ((Number) result.getMealNutritionSummary().get("totalSugarG")).intValue());

        request.setPortionGrams(Map.of(1L, new BigDecimal("50.5")));
        var adjusted = service.evaluatePersonalWarning(request);
        assertEquals(414.1, ((Number) adjusted.getMealNutritionSummary().get("totalSodiumMg")).doubleValue());

        request.setPortionGrams(null);
        packaged.setDataDomain("US");
        packaged.setCategory("热炒");
        packaged.setCookingMethod("现炒");
        var cooked = service.evaluatePersonalWarning(request);
        assertEquals(1640.0, ((Number) cooked.getMealNutritionSummary().get("totalSodiumMg")).doubleValue());
        assertEquals("YELLOW_CARE", cooked.getWarningLevel());
    }

    @Test
    void partiallyUnknownNutrientDoesNotEraseKnownWarningsOrBecomeZero() {
        var other = FoodDish.builder().id(2L).dishName("汤").proteinG(BigDecimal.TEN).build();
        when(dishes.selectBatchIds(anyList())).thenReturn(List.of(packaged, other));
        request.setDishIds(List.of(1L, 2L));
        request.setPortionGrams(Map.of(1L, BigDecimal.valueOf(200)));
        var result = service.evaluatePersonalWarning(request);
        var meal = result.getMealNutritionSummary();
        assertReview(result, "营养");
        assertNull(meal.get("totalSodiumMg"));
        assertNull(meal.get("sodiumNrvPercent"));
        assertNull(meal.get("totalSugarG"));
        assertEquals(28.0, ((Number) meal.get("totalProteinG")).doubleValue());
        assertTrue(result.getHealthAdviceList().stream().anyMatch(x -> x.contains("已知部分") && x.contains("1640")));
    }

    @Test
    void invalidPortionIsRejectedBeforeSaving() {
        for (var entry : List.of(Map.of(1L, BigDecimal.ZERO), Map.of(2L, BigDecimal.TEN),
                Map.of(1L, new BigDecimal("2.05")), Map.of(1L, BigDecimal.valueOf(10000)))) {
            request.setPortionGrams(entry);
            assertThrows(IllegalArgumentException.class, () -> service.evaluatePersonalWarning(request));
        }
        verifyNoInteractions(history);
    }

    private void assertReview(PersonalWarningResultVO result, String reason) {
        assertEquals("YELLOW_CARE", result.getWarningLevel());
        assertTrue(result.getReviewReasons().stream().anyMatch(x -> x.contains(reason)));
    }
}
