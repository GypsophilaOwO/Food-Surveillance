package com.campus.foodsurveillance;

import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.campus.foodsurveillance.aspect.RolePermissionAspect;
import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.controller.*;
import com.campus.foodsurveillance.dto.DishCheckDTO;
import com.campus.foodsurveillance.dto.DishCreateDTO;
import com.campus.foodsurveillance.dto.HealthProfileDTO;
import com.campus.foodsurveillance.dto.PersonalCheckDTO;
import com.campus.foodsurveillance.exception.GlobalExceptionHandler;
import com.campus.foodsurveillance.exception.ResourceNotFoundException;
import com.campus.foodsurveillance.event.HighRiskInspectionEvent;
import com.campus.foodsurveillance.event.HighRiskInspectionEventListener;
import com.campus.foodsurveillance.interceptor.JwtInterceptor;
import com.campus.foodsurveillance.mapper.CanteenStallMapper;
import com.campus.foodsurveillance.mapper.CrossHazardRuleMapper;
import com.campus.foodsurveillance.mapper.FoodDishMapper;
import com.campus.foodsurveillance.mapper.FoodIngredientMapper;
import com.campus.foodsurveillance.mapper.HazardInspectionLogMapper;
import com.campus.foodsurveillance.mapper.PersonalWarningLogMapper;
import com.campus.foodsurveillance.mapper.UserMapper;
import com.campus.foodsurveillance.ml.DlServiceClient;
import com.campus.foodsurveillance.ml.MlInferenceEngine;
import com.campus.foodsurveillance.model.*;
import com.campus.foodsurveillance.service.*;
import com.campus.foodsurveillance.service.impl.CanteenStallServiceImpl;
import com.campus.foodsurveillance.service.impl.FoodDishServiceImpl;
import com.campus.foodsurveillance.service.impl.MlInspectionServiceImpl;
import com.campus.foodsurveillance.service.impl.PersonalWarningServiceImpl;
import com.campus.foodsurveillance.service.impl.UserServiceImpl;
import com.campus.foodsurveillance.util.JwtUtil;
import com.campus.foodsurveillance.util.RedisUtil;
import com.campus.foodsurveillance.vo.MlPredictionResultVO;
import com.campus.foodsurveillance.vo.OcrScanResultVO;
import com.campus.foodsurveillance.vo.PageResultVO;
import com.campus.foodsurveillance.vo.PersonalWarningResultVO;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import org.springframework.aop.aspectj.annotation.AspectJProxyFactory;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.math.BigDecimal;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 综合升级回归测试：
 * 1. 修复过敏原分类/同义词漏判缺陷（海鲜 -> 海虾/水产海鲜）
 * 2. JWT Redis 主动登出黑名单失效校验
 * 3. IDOR 资源归属越权拦截（403）
 * 4. 关键管理写接口 @RequireRole RBAC 防护（403）
 * 5. 高危巡检异步事件监听器自动生成通告及去重
 * 6. 配料表拍照 OCR 接口联动契约
 */
class UpgradeSecurityAndFeaturesTest {

    @AfterEach
    void tearDown() {
        UserContext.clear();
    }

    private JwtUtil createJwtUtil() {
        JwtUtil jwtUtil = new JwtUtil();
        ReflectionTestUtils.setField(jwtUtil, "secret",
                "food-surveillance-system-jwt-secret-key-2026-safe-security-token-architecture");
        ReflectionTestUtils.setField(jwtUtil, "expiration", 604800000L);
        return jwtUtil;
    }

    @Test
    @DisplayName("测试1：海鲜过敏原应通过成分分类与同义词簇准确拦截海虾菜品")
    void testSeafoodAllergenMatchesShrimpAndAquaticCategory() {
        UserMapper userMapper = Mockito.mock(UserMapper.class);
        UserHealthProfileService healthProfileService = Mockito.mock(UserHealthProfileService.class);
        FoodDishMapper dishMapper = Mockito.mock(FoodDishMapper.class);
        FoodIngredientMapper ingredientMapper = Mockito.mock(FoodIngredientMapper.class);
        DishIngredientRelationService relationService = Mockito.mock(DishIngredientRelationService.class);
        CrossHazardDetectionService crossService = Mockito.mock(CrossHazardDetectionService.class);
        PersonalWarningLogMapper logMapper = Mockito.mock(PersonalWarningLogMapper.class);

        DlServiceClient offlineClient = new DlServiceClient(false, "http://localhost:8000", 300);
        MlInferenceEngine mlEngine = new MlInferenceEngine(offlineClient);
        mlEngine.init();

        Mockito.when(userMapper.selectById(2L)).thenReturn(
                User.builder().id(2L).username("student_zhang").realName("张同学").role("STUDENT").build());
        Mockito.when(healthProfileService.getByUserId(2L)).thenReturn(
                UserHealthProfile.builder().userId(2L).allergens("海鲜,花生").build());
        Mockito.when(dishMapper.selectBatchIds(List.of(5L))).thenReturn(
                List.of(FoodDish.builder().id(5L).dishName("海鲜基围虾砂锅粥").category("汤煲").build()));
        Mockito.when(relationService.getByDishId(5L)).thenReturn(
                List.of(DishIngredientRelation.builder().dishId(5L).ingredientId(4L).isRaw(1).build()));
        Mockito.when(ingredientMapper.selectBatchIds(List.of(4L))).thenReturn(
                List.of(FoodIngredient.builder()
                        .id(4L).name("海虾").category("水产海鲜")
                        .hazardLevel(1).purineLevel("HIGH").glycemicIndex("LOW").commonAllergen(1)
                        .build()));
        Mockito.when(crossService.detectMultiDishCrossHazards(any())).thenReturn(Collections.emptyList());

        PersonalWarningServiceImpl service = new PersonalWarningServiceImpl(
                userMapper, healthProfileService, dishMapper, ingredientMapper,
                relationService, crossService, mlEngine
        );
        ReflectionTestUtils.setField(service, "baseMapper", logMapper);

        PersonalCheckDTO dto = new PersonalCheckDTO();
        dto.setUserId(2L);
        dto.setDishIds(List.of(5L));

        PersonalWarningResultVO result = service.evaluatePersonalWarning(dto);
        assertEquals("RED_DANGER", result.getWarningLevel());
        assertFalse(result.getMatchedAllergens().isEmpty(), "海鲜过敏用户选购含海虾菜品必须触发过敏原冲突");
        assertTrue(result.getMatchedAllergens().stream().anyMatch(msg -> msg.contains("海虾") || msg.contains("水产海鲜")));
    }

    @Test
    @DisplayName("测试2：退出登录将 JWT 加入 Redis 黑名单后拦截后续请求返回 401")
    void testJwtLogoutBlacklistRejectsToken() throws Exception {
        JwtUtil jwtUtil = createJwtUtil();
        RedisUtil redisUtil = Mockito.mock(RedisUtil.class);
        UserServiceImpl userService = new UserServiceImpl(new BCryptPasswordEncoder(), jwtUtil, redisUtil);

        String token = jwtUtil.generateToken(2L, "student_zhang", "STUDENT");
        String expectedKey = JwtInterceptor.BLACKLIST_KEY_PREFIX + JwtUtil.sha256Hex(token);

        userService.logout(token);
        Mockito.verify(redisUtil).set(eq(expectedKey), eq("1"), anyLong());

        Mockito.when(redisUtil.hasKey(expectedKey)).thenReturn(true);
        JwtInterceptor interceptor = new JwtInterceptor(jwtUtil, redisUtil);
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/auth/info");
        request.addHeader("Authorization", "Bearer " + token);
        MockHttpServletResponse response = new MockHttpServletResponse();

        boolean allowed = interceptor.preHandle(request, response, new Object());
        assertFalse(allowed);
        assertEquals(401, response.getStatus());
        assertTrue(response.getContentAsString().contains("注销"));
    }

    @Test
    @DisplayName("测试3：IDOR 防护阻止普通学生越权查询或篡改他人档案与历史流水")
    void testIdorOwnershipChecks() {
        UserHealthProfileService healthProfileService = Mockito.mock(UserHealthProfileService.class);
        PersonalWarningService warningService = Mockito.mock(PersonalWarningService.class);
        UserService userService = Mockito.mock(UserService.class);

        HealthProfileController healthController = new HealthProfileController(healthProfileService);
        PersonalWarningController warningController = new PersonalWarningController(warningService);
        AuthController authController = new AuthController(userService);

        UserContext.setCurrentUserId(2L);
        UserContext.setCurrentUserRole("STUDENT");

        assertEquals(403, healthController.getProfile(3L).getCode());
        HealthProfileDTO updateOtherDto = new HealthProfileDTO();
        updateOtherDto.setUserId(3L);
        assertEquals(403, healthController.saveOrUpdate(updateOtherDto).getCode());
        assertEquals(403, warningController.getHistory(3L).getCode());
        assertEquals(403, authController.getUserInfo(3L).getCode());

        UserContext.setCurrentUserId(1L);
        UserContext.setCurrentUserRole("ADMIN");
        Mockito.when(healthProfileService.getByUserId(3L)).thenReturn(UserHealthProfile.builder().userId(3L).build());
        assertEquals(200, healthController.getProfile(3L).getCode());
    }

    @Test
    @DisplayName("测试4：普通学生角色调用受 @RequireRole 保护的管理写接口返回 403")
    void testRequireRoleProtectionOnManagementEndpoints() {
        RolePermissionAspect aspect = new RolePermissionAspect();

        DishController dishTarget = new DishController(
                Mockito.mock(FoodDishService.class),
                Mockito.mock(DishIngredientRelationService.class),
                Mockito.mock(FoodIngredientService.class));
        AspectJProxyFactory dishFactory = new AspectJProxyFactory(dishTarget);
        dishFactory.addAspect(aspect);
        DishController dishProxy = dishFactory.getProxy();

        StallController stallTarget = new StallController(Mockito.mock(CanteenStallService.class));
        AspectJProxyFactory stallFactory = new AspectJProxyFactory(stallTarget);
        stallFactory.addAspect(aspect);
        StallController stallProxy = stallFactory.getProxy();

        BulletinController bulletinTarget = new BulletinController(Mockito.mock(EarlyWarningBulletinService.class));
        AspectJProxyFactory bulletinFactory = new AspectJProxyFactory(bulletinTarget);
        bulletinFactory.addAspect(aspect);
        BulletinController bulletinProxy = bulletinFactory.getProxy();

        MlInspectionController mlTarget = new MlInspectionController(Mockito.mock(MlInspectionService.class));
        AspectJProxyFactory mlFactory = new AspectJProxyFactory(mlTarget);
        mlFactory.addAspect(aspect);
        MlInspectionController mlProxy = mlFactory.getProxy();

        UserContext.setCurrentUserId(2L);
        UserContext.setCurrentUserRole("STUDENT");

        assertEquals(403, dishProxy.updateStatus(1L, 0).getCode());
        assertEquals(403, stallProxy.updateStatus(1L, 0).getCode());
        assertEquals(403, bulletinProxy.revokeBulletin(1L).getCode());
        assertEquals(403, mlProxy.runInspection(new DishCheckDTO()).getCode());
    }

    @Test
    @DisplayName("测试5：高危巡检异步事件监听应生成预警通告并按同标题+同档口去重")
    void testHighRiskInspectionEventListenerDeduplication() {
        EarlyWarningBulletinService bulletinService = Mockito.mock(EarlyWarningBulletinService.class);
        Mockito.when(bulletinService.count(any())).thenReturn(0L, 1L);

        HighRiskInspectionEventListener listener = new HighRiskInspectionEventListener(bulletinService);
        HighRiskInspectionEvent event = new HighRiskInspectionEvent(
                this, 10L, 5L, "泰式生鲜三文鱼轻食沙拉", 3L, "HIGH_HAZARD", 91.2);

        listener.onHighRiskDetected(event);
        listener.onHighRiskDetected(event);

        Mockito.verify(bulletinService, Mockito.times(1)).publishAndEvict(any(EarlyWarningBulletin.class));
    }

    @Test
    @DisplayName("测试6：包装配料表 OCR 接口返回识别行、高关注添加剂与 PyTorch 风险评定")
    void testCrossHazardOcrScanEndpoint() throws Exception {
        CrossHazardDetectionService detectionService = Mockito.mock(CrossHazardDetectionService.class);
        CrossHazardRuleMapper ruleMapper = Mockito.mock(CrossHazardRuleMapper.class);

        OcrScanResultVO mockVo = OcrScanResultVO.builder()
                .imageUrl("/api/uploads/label.png")
                .ocrLines(List.of("配料：小麦粉、鲜牛奶、花生碎、亚硝酸钠、日落黄"))
                .extractedText("配料：小麦粉、鲜牛奶、花生碎、亚硝酸钠、日落黄")
                .detectedIngredients(List.of("小麦粉", "鲜牛奶", "花生碎", "亚硝酸钠", "日落黄"))
                .highConcernAdditives(List.of("亚硝酸钠", "日落黄"))
                .matchedAllergenHints(List.of("花生", "牛奶/乳制品"))
                .mlPrediction(MlPredictionResultVO.builder()
                        .predictedLevel("HIGH_HAZARD")
                        .riskScore(91.0)
                        .novaProcessingLevel(4)
                        .build())
                .build();
        Mockito.when(detectionService.scanLabelImage(any())).thenReturn(mockVo);

        MockMvc mockMvc = MockMvcBuilders.standaloneSetup(new CrossHazardController(detectionService, ruleMapper)).build();
        MockMultipartFile file = new MockMultipartFile("file", "label.png", "image/png", new byte[]{1, 2, 3, 4});

        mockMvc.perform(multipart("/cross-hazard/scan-label-image").file(file))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.highConcernAdditives[0]").value("亚硝酸钠"))
                .andExpect(jsonPath("$.data.mlPrediction.predictedLevel").value("HIGH_HAZARD"))
                .andExpect(jsonPath("$.data.mlPrediction.novaProcessingLevel").value(4));
    }

    @Test
    @DisplayName("测试7：总览聚合统计接口应在 SQL 聚合后写入 Redis 缓存并准确映射等级分布")
    void testOverviewStatsAggregatesCountsAndUsesCache() {
        CrossHazardDetectionService crossService = Mockito.mock(CrossHazardDetectionService.class);
        FoodDishMapper dishMapper = Mockito.mock(FoodDishMapper.class);
        CanteenStallMapper stallMapper = Mockito.mock(CanteenStallMapper.class);
        MlInferenceEngine mlEngine = Mockito.mock(MlInferenceEngine.class);
        HazardInspectionLogMapper inspMapper = Mockito.mock(HazardInspectionLogMapper.class);
        RedisUtil redisUtil = Mockito.mock(RedisUtil.class);
        ApplicationEventPublisher publisher = Mockito.mock(ApplicationEventPublisher.class);

        Mockito.when(redisUtil.get("inspection:overview:stats")).thenReturn(null);
        Mockito.when(stallMapper.selectCount(Mockito.isNull())).thenReturn(8L);
        Mockito.when(stallMapper.selectCount(Mockito.notNull())).thenReturn(6L);
        Mockito.when(dishMapper.selectCount(Mockito.isNull())).thenReturn(150L);

        Map<String, Object> agg = new HashMap<>();
        agg.put("totalInspections", 1500L);
        agg.put("pendingInspections", 220L);
        agg.put("rectifiedCount", 780L);
        agg.put("dismissedCount", 500L);
        agg.put("safeCount", 550L);
        agg.put("lowRiskCount", 420L);
        agg.put("mediumRiskCount", 360L);
        agg.put("highHazardCount", 170L);
        Mockito.when(inspMapper.selectOverviewCounts()).thenReturn(agg);
        Mockito.when(inspMapper.selectRecentPendingSummary(6))
                .thenReturn(List.of(Map.of("inspectionId", 101L, "dishName", "麻婆豆腐")));

        MlInspectionServiceImpl service = new MlInspectionServiceImpl(
                crossService, dishMapper, stallMapper, mlEngine, inspMapper, redisUtil, publisher);
        ReflectionTestUtils.setField(service, "baseMapper", inspMapper);

        Map<String, Object> stats = service.getOverviewStats();
        assertEquals(8L, stats.get("totalStalls"));
        assertEquals(6L, stats.get("excellentStalls"));
        assertEquals(150L, stats.get("totalDishes"));
        assertEquals(1500L, stats.get("totalInspections"));
        assertEquals(220L, stats.get("pendingInspections"));
        @SuppressWarnings("unchecked")
        Map<String, Object> dist = (Map<String, Object>) stats.get("levelDistribution");
        assertEquals(170L, dist.get("HIGH_HAZARD"));
        Mockito.verify(redisUtil).set(eq("inspection:overview:stats"), any(), eq(60L));
    }

    @Test
    @DisplayName("测试8：菜品分页检索接口应将页大小限制在 1..50 并透传筛选结果")
    void testDishPagePaginationAndSizeClamping() {
        DishIngredientRelationService relService = Mockito.mock(DishIngredientRelationService.class);
        FoodDishMapper dishMapper = Mockito.mock(FoodDishMapper.class);
        FoodIngredientService ingService = Mockito.mock(FoodIngredientService.class);
        RedisUtil redisUtil = Mockito.mock(RedisUtil.class);

        Page<FoodDish> mockPage = new Page<>(1, 50, 150);
        mockPage.setRecords(List.of(FoodDish.builder().id(1L).dishName("番茄炒鸡蛋").category("热炒").build()));
        Mockito.when(dishMapper.selectPage(any(), any())).thenReturn(mockPage);

        FoodDishServiceImpl dishService = new FoodDishServiceImpl(relService, dishMapper, ingService, redisUtil);
        ReflectionTestUtils.setField(dishService, "baseMapper", dishMapper);

        PageResultVO<FoodDish> res = dishService.listDishesPage(0, 999, 1L, "热炒", "番茄", 1);
        @SuppressWarnings("unchecked")
        ArgumentCaptor<Page<FoodDish>> pageCaptor = ArgumentCaptor.forClass(Page.class);
        Mockito.verify(dishMapper).selectPage(pageCaptor.capture(), any());
        assertEquals(1L, pageCaptor.getValue().getCurrent());
        assertEquals(50L, pageCaptor.getValue().getSize());
        assertEquals(150L, res.getTotal());
        assertEquals(1, res.getRecords().size());
        assertEquals("番茄炒鸡蛋", res.getRecords().get(0).getDishName());
    }

    @Test
    @DisplayName("测试9：新建菜品应自动继承所属档口数据域且支持最新倒序分页查询")
    void testCreateDishInheritsStallDomainAndLatestPage() {
        DishIngredientRelationService relService = Mockito.mock(DishIngredientRelationService.class);
        FoodDishMapper dishMapper = Mockito.mock(FoodDishMapper.class);
        FoodIngredientService ingService = Mockito.mock(FoodIngredientService.class);
        RedisUtil redisUtil = Mockito.mock(RedisUtil.class);

        Mockito.when(dishMapper.selectStallDomain(9L)).thenReturn("US");
        Mockito.when(dishMapper.insert(any(FoodDish.class))).thenAnswer(inv -> {
            FoodDish d = inv.getArgument(0);
            d.setId(999L);
            return 1;
        });

        FoodDishServiceImpl dishService = new FoodDishServiceImpl(relService, dishMapper, ingService, redisUtil);
        ReflectionTestUtils.setField(dishService, "baseMapper", dishMapper);

        DishCreateDTO.IngredientItem item = new DishCreateDTO.IngredientItem();
        item.setIngredientId(3L);
        item.setProportion("主料(100%)");
        item.setDosageMg(new BigDecimal("100"));
        item.setIsRaw(0);

        DishCreateDTO dto = new DishCreateDTO();
        dto.setStallId(9L);
        dto.setDishName("Quantum Mystery Dish");
        dto.setCategory("乳制品");
        dto.setPrice(new BigDecimal("3.99"));
        dto.setIngredients(List.of(item));

        FoodDish created = dishService.createDishWithIngredients(dto);
        assertEquals("US", created.getDataDomain());
        assertEquals(999L, created.getId());
        Mockito.verify(dishMapper).selectStallDomain(9L);
        Mockito.verify(relService).save(any(DishIngredientRelation.class));

        Page<FoodDish> latestPage = new Page<>(1, 50, 1);
        latestPage.setRecords(List.of(created));
        Mockito.when(dishMapper.selectPage(any(), any())).thenReturn(latestPage);

        PageResultVO<FoodDish> pageRes = dishService.listDishesPage(1, 50, null, null, null, 1, "US", true);
        assertEquals(1, pageRes.getRecords().size());
        assertEquals("Quantum Mystery Dish", pageRes.getRecords().get(0).getDishName());
        Mockito.verify(dishMapper).selectPage(any(), any());
    }

    @Test
    @DisplayName("测试10：不存在的菜品返回 404 语义，档口新增同时清除 CN/US 分域统计缓存")
    void testNotFoundReturns404AndStallEvictsDomainStatsCaches() throws Exception {
        CrossHazardDetectionService detectionService = Mockito.mock(CrossHazardDetectionService.class);
        Mockito.when(detectionService.inspectDish(any()))
                .thenThrow(new ResourceNotFoundException("菜品不存在: 99999"));
        MockMvc mockMvc = MockMvcBuilders.standaloneSetup(
                        new CrossHazardController(detectionService, Mockito.mock(CrossHazardRuleMapper.class)))
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();

        mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post("/cross-hazard/inspect-dish")
                        .contentType("application/json")
                        .content("{\"dishId\":99999}"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value(404));

        CanteenStallMapper stallMapper = Mockito.mock(CanteenStallMapper.class);
        RedisUtil redisUtil = Mockito.mock(RedisUtil.class);
        CanteenStallServiceImpl stallService = new CanteenStallServiceImpl(redisUtil);
        ReflectionTestUtils.setField(stallService, "baseMapper", stallMapper);

        CanteenStall newStall = CanteenStall.builder().stallName("US Pure Market").dataDomain("US").build();
        stallService.createAndEvict(newStall);
        Mockito.verify(redisUtil).delete("inspection:overview:stats");
        Mockito.verify(redisUtil).delete("inspection:overview:stats:CN");
        Mockito.verify(redisUtil).delete("inspection:overview:stats:US");
    }
}
