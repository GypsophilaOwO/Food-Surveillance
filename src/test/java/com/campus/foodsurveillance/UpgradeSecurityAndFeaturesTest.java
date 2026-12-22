package com.campus.foodsurveillance;

import com.campus.foodsurveillance.service.SiteAccounts;

import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.campus.foodsurveillance.aspect.RolePermissionAspect;
import com.campus.foodsurveillance.common.Result;
import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.controller.*;
import com.campus.foodsurveillance.dto.AiPolicyUpdateDTO;
import com.campus.foodsurveillance.dto.AiReviewSubmitDTO;
import com.campus.foodsurveillance.dto.BatchRiskScanDTO;
import com.campus.foodsurveillance.dto.DishCheckDTO;
import com.campus.foodsurveillance.dto.DishCreateDTO;
import com.campus.foodsurveillance.dto.HealthMemberDTO;
import com.campus.foodsurveillance.dto.HealthProfileDTO;
import com.campus.foodsurveillance.dto.LoginDTO;
import com.campus.foodsurveillance.dto.OcrIngredientMatchDTO;
import com.campus.foodsurveillance.dto.PersonalCheckDTO;
import com.campus.foodsurveillance.dto.StallCreateDTO;
import com.campus.foodsurveillance.dto.StallInspectionCheckDTO;
import com.campus.foodsurveillance.dto.StallInspectionWorkOrderDTO;
import com.campus.foodsurveillance.exception.AccessDeniedException;
import com.campus.foodsurveillance.exception.GlobalExceptionHandler;
import com.campus.foodsurveillance.exception.ResourceNotFoundException;
import com.campus.foodsurveillance.event.HighRiskInspectionEvent;
import com.campus.foodsurveillance.event.HighRiskInspectionEventListener;
import com.campus.foodsurveillance.interceptor.JwtInterceptor;
import com.campus.foodsurveillance.mapper.AiPolicyConfigMapper;
import com.campus.foodsurveillance.mapper.AiReviewFeedbackMapper;
import com.campus.foodsurveillance.mapper.CanteenStallMapper;
import com.campus.foodsurveillance.mapper.CrossHazardRuleMapper;
import com.campus.foodsurveillance.mapper.DrugFoodConflictMapper;
import com.campus.foodsurveillance.mapper.FoodAdditiveStandardMapper;
import com.campus.foodsurveillance.mapper.FoodDishMapper;
import com.campus.foodsurveillance.mapper.FoodHazardControlGuideMapper;
import com.campus.foodsurveillance.mapper.FoodIngredientMapper;
import com.campus.foodsurveillance.mapper.HazardInspectionLogMapper;
import com.campus.foodsurveillance.mapper.PersonalWarningLogMapper;
import com.campus.foodsurveillance.mapper.UserHealthMemberMapper;
import com.campus.foodsurveillance.mapper.UserMapper;
import com.campus.foodsurveillance.ml.DlServiceClient;
import com.campus.foodsurveillance.ml.MlInferenceEngine;
import com.campus.foodsurveillance.model.*;
import com.campus.foodsurveillance.service.*;
import com.campus.foodsurveillance.service.impl.AiGovernanceServiceImpl;
import com.campus.foodsurveillance.service.impl.CanteenStallServiceImpl;
import com.campus.foodsurveillance.service.impl.CrossHazardDetectionServiceImpl;
import com.campus.foodsurveillance.service.impl.FoodDishServiceImpl;
import com.campus.foodsurveillance.service.impl.MlInspectionServiceImpl;
import com.campus.foodsurveillance.service.impl.PersonalWarningServiceImpl;
import com.campus.foodsurveillance.service.impl.UserServiceImpl;
import com.campus.foodsurveillance.util.JwtUtil;
import com.campus.foodsurveillance.util.RedisUtil;
import com.campus.foodsurveillance.vo.DishSafetyReportVO;
import com.campus.foodsurveillance.vo.DishValidationResultVO;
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
import org.springframework.data.redis.RedisConnectionFailureException;
import org.springframework.data.redis.core.RedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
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
 * 5. 高危巡检事务内事件监听器自动生成通告及去重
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
        UserServiceImpl userService = new UserServiceImpl(new BCryptPasswordEncoder(), jwtUtil, redisUtil, org.mockito.Mockito.mock(SiteAccounts.class));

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
        assertEquals(403, healthController.getProfile(3L).getCode());
        assertEquals(403, healthController.deleteProfile(3L).getCode());
        assertEquals(403, healthController.saveOrUpdate(updateOtherDto).getCode());
        assertEquals(403, warningController.getHistory(3L).getCode());
        assertEquals(200, healthController.getProfile(1L).getCode());
    }

    @Test
    @DisplayName("测试4：普通学生角色调用受 @RequireRole 保护的管理写接口返回 403")
    void testRequireRoleProtectionOnManagementEndpoints() {
        RolePermissionAspect aspect = new RolePermissionAspect();

        DishController dishTarget = new DishController(
                Mockito.mock(FoodDishService.class));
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
    @DisplayName("测试5：高危巡检事务内事件监听应生成预警通告并按同标题+同档口去重")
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

        // The previous shared summary could contain review notes. Never reuse it after upgrading.
        Mockito.when(redisUtil.get("inspection:overview:stats")).thenReturn(
                Map.of("demoExcluded", true, "recentPending", List.of(Map.of("rectificationRemark", "internal-note"))));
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
                crossService, dishMapper, stallMapper, mlEngine, inspMapper, redisUtil, publisher, null);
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
        assertFalse(stats.toString().contains("internal-note"));
        assertEquals(true, stats.get("publicSummary"));
        Mockito.when(redisUtil.get("inspection:overview:stats")).thenReturn(stats);
        assertEquals(stats, service.getOverviewStats());
        Mockito.verify(inspMapper).selectOverviewCounts();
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

    @Test
    @DisplayName("测试11：STALL_STAFF 跨档口新增或下架菜品应返回 403，本人所属档口允许通过")
    void testStallStaffHorizontalIsolationOnDishes() {
        FoodDishService dishService = Mockito.mock(FoodDishService.class);
        DishController controller = new DishController(dishService);

        UserContext.setCurrentUserId(4L);
        UserContext.setCurrentUserRole("STALL_STAFF");
        UserContext.setCurrentStallId(1L);

        DishCreateDTO otherStallDto = new DishCreateDTO();
        otherStallDto.setStallId(2L);
        otherStallDto.setDishName("越权菜品");
        assertEquals(403, controller.createDish(otherStallDto).getCode());

        Mockito.when(dishService.getById(88L)).thenReturn(FoodDish.builder().id(88L).stallId(2L).build());
        assertEquals(403, controller.updateStatus(88L, 0).getCode());

        Mockito.when(dishService.getById(11L)).thenReturn(FoodDish.builder().id(11L).stallId(1L).build());
        Mockito.when(dishService.updateStatusAndEvict(11L, 0)).thenReturn(true);
        assertEquals(200, controller.updateStatus(11L, 0).getCode());
    }

    @Test
    @DisplayName("测试12：巡检四态审批流应阻止商户跨档口处置或自审结案，仅 ADMIN 可复核销号或驳回")
    void testInspectionFourStateApprovalSeparationOfDuties() {
        HazardInspectionLogMapper inspMapper = Mockito.mock(HazardInspectionLogMapper.class);
        RedisUtil redisUtil = Mockito.mock(RedisUtil.class);
        CanteenStallMapper stallMapper = Mockito.mock(CanteenStallMapper.class);
        MlInspectionServiceImpl service = new MlInspectionServiceImpl(
                Mockito.mock(CrossHazardDetectionService.class),
                Mockito.mock(FoodDishMapper.class),
                stallMapper,
                Mockito.mock(MlInferenceEngine.class),
                inspMapper,
                redisUtil,
                Mockito.mock(ApplicationEventPublisher.class),
                null);
        ReflectionTestUtils.setField(service, "baseMapper", inspMapper);

        HazardInspectionLog stall1Log = HazardInspectionLog.builder()
                .id(101L).stallId(1L).inspectionStatus("PENDING").build();
        HazardInspectionLog stall2Log = HazardInspectionLog.builder()
                .id(102L).stallId(2L).inspectionStatus("PENDING").build();
        Mockito.when(inspMapper.lockForUpdate(101L)).thenReturn(stall1Log);
        Mockito.when(inspMapper.lockForUpdate(102L)).thenReturn(stall2Log);
        Mockito.when(inspMapper.updateById(any(HazardInspectionLog.class))).thenReturn(1);
        Mockito.when(stallMapper.lockForInspection(1L)).thenReturn(CanteenStall.builder().id(1L).build());
        Mockito.when(stallMapper.updateById(any(CanteenStall.class))).thenReturn(1);

        // STALL_STAFF 绑定 1 号档口：跨档口操作 102 必须抛出 403
        UserContext.setCurrentUserId(4L);
        UserContext.setCurrentUserRole("STALL_STAFF");
        UserContext.setCurrentStallId(1L);
        assertThrows(AccessDeniedException.class, () -> service.updateRectification(102L, "SUBMITTED", "越权提交"));

        // STALL_STAFF 尝试自审结案 RECTIFIED 或 DISMISSED 必须抛出 403
        assertThrows(AccessDeniedException.class, () -> service.updateRectification(101L, "RECTIFIED", "自行销号"));
        assertThrows(AccessDeniedException.class, () -> service.updateRectification(101L, "DISMISSED", "自行豁免"));

        // STALL_STAFF 对本档口提交 SUBMITTED 放行
        assertTrue(service.updateRectification(101L, "SUBMITTED", "已完成整改请复核"));
        assertEquals("SUBMITTED", stall1Log.getInspectionStatus());

        // ADMIN 复核驳回 REJECTED 后复核通过 RECTIFIED 均放行
        UserContext.setCurrentUserId(1L);
        UserContext.setCurrentUserRole("ADMIN");
        UserContext.setCurrentStallId(null);
        assertTrue(service.updateRectification(101L, "REJECTED", "温控照片不清，退回重改"));
        assertEquals("REJECTED", stall1Log.getInspectionStatus());
        assertTrue(service.updateRectification(101L, "RECTIFIED", "二次现场核验通过"));
        assertEquals("RECTIFIED", stall1Log.getInspectionStatus());
    }

    @Test
    @DisplayName("测试13：文件上传应严格校验图像真实魔数与分辨率，且不泄露服务器物理 storagePath")
    void testFileUploadMagicBytesAndNoStoragePathLeak() throws Exception {
        Path tempDir = Files.createTempDirectory("foodsec-upload-test-");
        try {
            FileStorageService storageService = new FileStorageService(tempDir.toString());
            FileController fileController = new FileController(storageService);

            // 1. 伪装成 .png 的文本/HTML 恶意负载必须被魔数校验拒绝
            MockMultipartFile spoofed = new MockMultipartFile(
                    "file", "evil.png", "image/png", "<html><script>alert(1)</script></html>".getBytes(StandardCharsets.UTF_8));
            assertEquals(400, fileController.upload(spoofed).getCode());

            // 2. 真实 PNG 图像通过校验并返回安全 URL，且响应体不包含 storagePath
            BufferedImage img = new BufferedImage(32, 32, BufferedImage.TYPE_INT_RGB);
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            ImageIO.write(img, "png", baos);
            MockMultipartFile validPng = new MockMultipartFile("file", "label.png", "image/png", baos.toByteArray());

            Result<Map<String, String>> res = fileController.upload(validPng);
            assertEquals(200, res.getCode());
            assertNotNull(res.getData().get("url"));
            assertTrue(res.getData().get("filename").endsWith(".png"));
            assertFalse(res.getData().containsKey("storagePath"), "上传响应不得泄露服务器内部绝对路径");
        } finally {
            try (var stream = Files.walk(tempDir)) {
                stream.sorted(java.util.Comparator.reverseOrder()).forEach(p -> {
                    try { Files.deleteIfExists(p); } catch (Exception ignored) {}
                });
            }
        }
    }

    @Test
    @DisplayName("测试14：登录认证强制 BCrypt 验密（拒绝明文）并在连续失败 5 次后触发临时锁定")
    void testStrictBcryptAndLoginBruteForceLockout() {
        JwtUtil jwtUtil = createJwtUtil();
        RedisUtil redisUtil = Mockito.mock(RedisUtil.class);
        UserMapper userMapper = Mockito.mock(UserMapper.class);
        BCryptPasswordEncoder encoder = new BCryptPasswordEncoder();

        UserServiceImpl service = new UserServiceImpl(encoder, jwtUtil, redisUtil, org.mockito.Mockito.mock(SiteAccounts.class));
        ReflectionTestUtils.setField(service, "baseMapper", userMapper);

        // 明文存储口令应被严格拒绝
        Mockito.when(userMapper.selectOne(any())).thenReturn(
                User.builder().id(9L).username("legacy_user").password("123456").role("STUDENT").build());
        LoginDTO legacyReq = new LoginDTO();
        legacyReq.setUsername("legacy_user");
        legacyReq.setPassword("123456");
        assertThrows(RuntimeException.class, () -> service.login(legacyReq));

        // 模拟连续失败 5 次后触发锁定提示
        Mockito.when(redisUtil.get("auth:login:fail:locked_user")).thenReturn(5L);
        LoginDTO lockedReq = new LoginDTO();
        lockedReq.setUsername("locked_user");
        lockedReq.setPassword("123456");
        RuntimeException lockedEx = assertThrows(RuntimeException.class, () -> service.login(lockedReq));
        assertTrue(lockedEx.getMessage().contains("临时锁定"));
    }

    @Test
    void publicSiteRejectsUnverifiedSessionsWhenRedisIsUnavailable() throws Exception {
        JwtUtil jwt = createJwtUtil();
        RedisUtil redis = Mockito.mock(RedisUtil.class);
        Mockito.when(redis.isRevoked(anyString())).thenThrow(new RedisConnectionFailureException("unavailable"));
        JwtInterceptor interceptor = new JwtInterceptor(jwt, redis);
        ReflectionTestUtils.setField(interceptor, "publicSite", true);
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/auth/info");
        request.addHeader("Authorization", "Bearer " + jwt.generateToken(2L, "sample", "STUDENT"));
        MockHttpServletResponse response = new MockHttpServletResponse();
        assertFalse(interceptor.preHandle(request, response, new Object()));
        assertEquals(503, response.getStatus());
        assertNull(UserContext.getCurrentUserId());
    }

    @Test
    void publicSiteDoesNotAuditLogoutBeforeRevocationSucceeds() {
        JwtUtil jwt = createJwtUtil();
        RedisUtil redis = Mockito.mock(RedisUtil.class);
        SiteAccounts accounts = Mockito.mock(SiteAccounts.class);
        UserServiceImpl service = new UserServiceImpl(new BCryptPasswordEncoder(), jwt, redis, accounts);
        ReflectionTestUtils.setField(service, "publicSite", true);
        Mockito.doThrow(new RedisConnectionFailureException("unavailable")).when(redis).revoke(anyString(), anyLong());
        String token = jwt.generateToken(2L, "sample", "STUDENT");
        assertThrows(RedisConnectionFailureException.class, () -> service.logout(token));
        Mockito.verifyNoInteractions(accounts);
    }

    @Test
    @DisplayName("测试15：Redis 断连异常时 RedisUtil 与 JwtInterceptor 应优雅降级不抛 500")
    @SuppressWarnings("unchecked")
    void testRedisUtilGracefulFallbackWhenRedisDown() throws Exception {
        RedisTemplate<String, Object> brokenTemplate = Mockito.mock(RedisTemplate.class);
        ValueOperations<String, Object> brokenOps = Mockito.mock(ValueOperations.class);
        Mockito.when(brokenTemplate.opsForValue()).thenReturn(brokenOps);
        Mockito.when(brokenOps.get(any())).thenThrow(new RedisConnectionFailureException("Redis down"));
        Mockito.when(brokenTemplate.hasKey(any())).thenThrow(new RedisConnectionFailureException("Redis down"));
        Mockito.when(brokenTemplate.delete(Mockito.anyString())).thenThrow(new RedisConnectionFailureException("Redis down"));

        RedisUtil resilientRedis = new RedisUtil(brokenTemplate);
        assertNull(resilientRedis.get("any:key"));
        assertEquals(Boolean.FALSE, resilientRedis.hasKey("any:key"));
        assertEquals(Boolean.FALSE, resilientRedis.delete("any:key"));

        // Redis 宕机时，合法 JWT 仍可通过签名验签进入上下文
        JwtUtil jwtUtil = createJwtUtil();
        String token = jwtUtil.generateToken(4L, "stall_wang", "STALL_STAFF", 1L);
        JwtInterceptor interceptor = new JwtInterceptor(jwtUtil, resilientRedis);
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/auth/info");
        request.addHeader("Authorization", "Bearer " + token);
        MockHttpServletResponse response = new MockHttpServletResponse();

        assertTrue(interceptor.preHandle(request, response, new Object()));
        assertEquals(4L, UserContext.getCurrentUserId());
        assertEquals("STALL_STAFF", UserContext.getCurrentUserRole());
        assertEquals(1L, UserContext.getCurrentStallId());
    }

    @Test
    @DisplayName("测试16：档口建档改用独立 StallCreateDTO 隔离实体字段并正常创建")
    void testStallCreateDtoIsolation() {
        CanteenStallService stallService = Mockito.mock(CanteenStallService.class);
        StallController controller = new StallController(stallService);

        StallCreateDTO dto = new StallCreateDTO();
        dto.setCanteenName("第二学生食堂");
        dto.setStallName("低油轻食简餐窗口");
        dto.setManagerName("陈师傅");
        dto.setContactPhone("13900001234");
        dto.setDataDomain("cn");

        Result<CanteenStall> res = controller.createStall(dto);
        assertEquals(200, res.getCode());
        assertEquals("CN", res.getData().getDataDomain());
        assertEquals("A", res.getData().getSafetyGrade());
        assertNull(res.getData().getId());
        Mockito.verify(stallService).createAndEvict(any(CanteenStall.class));
    }

    @Test
    @DisplayName("测试17：AI 风控策略热更新联动本地规则容灾开关，且非 ADMIN 修改策略返回 403")
    void testAiGovernancePolicyHotUpdateAndRoleGuard() {
        AiPolicyConfigMapper policyMapper = Mockito.mock(AiPolicyConfigMapper.class);
        AiReviewFeedbackMapper feedbackMapper = Mockito.mock(AiReviewFeedbackMapper.class);
        HazardInspectionLogMapper inspMapper = Mockito.mock(HazardInspectionLogMapper.class);
        FoodDishMapper dishMapper = Mockito.mock(FoodDishMapper.class);
        CanteenStallMapper stallMapper = Mockito.mock(CanteenStallMapper.class);
        UserMapper userMapper = Mockito.mock(UserMapper.class);
        CrossHazardDetectionService crossService = Mockito.mock(CrossHazardDetectionService.class);
        MlInferenceEngine mlEngine = new MlInferenceEngine(new DlServiceClient(false, "http://localhost:8000", 200));
        RedisUtil redisUtil = Mockito.mock(RedisUtil.class);
        ApplicationEventPublisher publisher = Mockito.mock(ApplicationEventPublisher.class);

        AiGovernanceServiceImpl govService = new AiGovernanceServiceImpl(
                policyMapper, feedbackMapper, inspMapper, dishMapper, stallMapper,
                userMapper, crossService, mlEngine, redisUtil, publisher);

        // 待整改分数线高于紧急通告分数线时应拒绝
        AiPolicyUpdateDTO badDto = new AiPolicyUpdateDTO();
        badDto.setPolicyMode("CUSTOM");
        badDto.setPendingOrderThreshold(BigDecimal.valueOf(85.0));
        badDto.setAutoBulletinThreshold(BigDecimal.valueOf(75.0));
        badDto.setReviewConfidenceFloor(BigDecimal.valueOf(0.80));
        badDto.setAutoBulletinEnabled(1);
        badDto.setForceRuleFallback(0);
        assertThrows(IllegalArgumentException.class, () -> govService.updatePolicy(badDto));

        // 正常保存严管策略并开启本地规则容灾模式
        AiPolicyUpdateDTO strictDto = new AiPolicyUpdateDTO();
        strictDto.setPolicyMode("CAMPUS_STRICT");
        strictDto.setPendingOrderThreshold(BigDecimal.valueOf(48.0));
        strictDto.setAutoBulletinThreshold(BigDecimal.valueOf(74.0));
        strictDto.setReviewConfidenceFloor(BigDecimal.valueOf(0.85));
        strictDto.setAutoBulletinEnabled(1);
        strictDto.setForceRuleFallback(1);

        AiPolicyConfig saved = govService.updatePolicy(strictDto);
        assertEquals("CAMPUS_STRICT", saved.getPolicyMode());
        assertTrue(mlEngine.isForceRuleFallback());
        assertEquals("RULE_FALLBACK", mlEngine.getDlServiceHealth().get("status"));

        // AOP 切面验证：STALL_STAFF 无权修改全站 AI 风控策略
        AiGovernanceController rawCtrl = new AiGovernanceController(govService);
        AspectJProxyFactory factory = new AspectJProxyFactory(rawCtrl);
        factory.addAspect(new RolePermissionAspect());
        AiGovernanceController proxyCtrl = factory.getProxy();

        UserContext.setCurrentUserId(4L);
        UserContext.setCurrentUserRole("STALL_STAFF");
        assertEquals(403, proxyCtrl.updatePolicy(strictDto).getCode());
    }

    @Test
    @DisplayName("测试18：情景批量排雷与 AI 人工复核支持自动派单并执行 STALL_STAFF 多租户隔离")
    void testBatchRiskScanAndHumanReviewTenantIsolation() {
        AiPolicyConfigMapper policyMapper = Mockito.mock(AiPolicyConfigMapper.class);
        AiReviewFeedbackMapper feedbackMapper = Mockito.mock(AiReviewFeedbackMapper.class);
        HazardInspectionLogMapper inspMapper = Mockito.mock(HazardInspectionLogMapper.class);
        FoodDishMapper dishMapper = Mockito.mock(FoodDishMapper.class);
        CanteenStallMapper stallMapper = Mockito.mock(CanteenStallMapper.class);
        UserMapper userMapper = Mockito.mock(UserMapper.class);
        CrossHazardDetectionService crossService = Mockito.mock(CrossHazardDetectionService.class);
        MlInferenceEngine mlEngine = new MlInferenceEngine();
        RedisUtil redisUtil = Mockito.mock(RedisUtil.class);
        ApplicationEventPublisher publisher = Mockito.mock(ApplicationEventPublisher.class);

        AiGovernanceServiceImpl govService = new AiGovernanceServiceImpl(
                policyMapper, feedbackMapper, inspMapper, dishMapper, stallMapper,
                userMapper, crossService, mlEngine, redisUtil, publisher);

        // STALL_STAFF (stallId=1) 尝试扫描其他档口 (stallId=2) 应被拒绝
        UserContext.setCurrentUserId(4L);
        UserContext.setCurrentUserRole("STALL_STAFF");
        UserContext.setCurrentStallId(1L);

        BatchRiskScanDTO crossStallScan = new BatchRiskScanDTO();
        crossStallScan.setStallId(2L);
        crossStallScan.setEnvTemp(34.0);
        crossStallScan.setStorageHours(4.0);
        assertThrows(AccessDeniedException.class, () -> govService.runScenarioBatchScan(crossStallScan));

        // ADMIN 执行高温批量排雷并自动生成工单
        UserContext.setCurrentUserId(1L);
        UserContext.setCurrentUserRole("ADMIN");
        UserContext.setCurrentStallId(null);

        FoodDish salmonDish = FoodDish.builder()
                .id(5L).stallId(3L).dishName("泰式生鲜三文鱼轻食沙拉").category("凉拌菜")
                .storageTemp("冷藏2-6℃").dataDomain("CN").status(1).build();
        Mockito.when(dishMapper.selectList(any())).thenReturn(java.util.List.of(salmonDish));
        Mockito.when(stallMapper.selectList(any())).thenReturn(java.util.List.of(
                CanteenStall.builder().id(3L).stallName("轻食沙拉工坊").canteenName("健康轻食中心").build()
        ));

        DishSafetyReportVO mockReport = DishSafetyReportVO.builder()
                .dishId(5L)
                .dishName("泰式生鲜三文鱼轻食沙拉")
                .crossHazardDetails(java.util.Collections.emptyList())
                .mlPrediction(MlPredictionResultVO.builder()
                        .predictedLevel("HIGH_HAZARD")
                        .riskScore(88.5)
                        .confidence(0.91)
                        .needsHumanReview(false)
                        .build())
                .build();
        Mockito.when(crossService.inspectDish(any(DishCheckDTO.class))).thenReturn(mockReport);
        Mockito.when(stallMapper.lockForInspection(3L)).thenReturn(CanteenStall.builder().id(3L).build());
        Mockito.when(stallMapper.updateById(any(CanteenStall.class))).thenReturn(1);
        Mockito.when(inspMapper.insert(any(HazardInspectionLog.class))).thenAnswer(inv -> {
            inv.<HazardInspectionLog>getArgument(0).setId(200L);
            return 1;
        });

        BatchRiskScanDTO adminScan = new BatchRiskScanDTO();
        adminScan.setDataDomain("CN");
        adminScan.setEnvTemp(34.0);
        adminScan.setStorageHours(4.0);
        adminScan.setAutoCreateWorkOrders(true);

        java.util.Map<String, Object> scanOut = govService.runScenarioBatchScan(adminScan);
        assertEquals(1, scanOut.get("scannedCount"));
        assertEquals(1, scanOut.get("highHazardCount"));
        assertEquals(1, scanOut.get("createdWorkOrders"));
        Mockito.verify(inspMapper).insert(any(HazardInspectionLog.class));
        Mockito.verify(publisher).publishEvent(any(HighRiskInspectionEvent.class));

        // STALL_STAFF (stallId=1) 尝试对 stallId=3 的巡检记录提交人工复核应被拒绝
        UserContext.setCurrentUserId(4L);
        UserContext.setCurrentUserRole("STALL_STAFF");
        UserContext.setCurrentStallId(1L);
        Mockito.when(inspMapper.selectById(99L)).thenReturn(
                HazardInspectionLog.builder().id(99L).dishId(5L).stallId(3L).mlPredictedLevel("HIGH_HAZARD").build()
        );
        AiReviewSubmitDTO reviewDto = new AiReviewSubmitDTO();
        reviewDto.setInspectionId(99L);
        reviewDto.setHumanVerdict("ACCURATE");
        reviewDto.setCorrectedLevel("HIGH_HAZARD");
        assertThrows(AccessDeniedException.class, () -> govService.submitReviewFeedback(reviewDto));
    }

    @Test
    @DisplayName("测试19：NMPA 临床药食冲突实时联动——左氧氟沙星×鲜牛奶触发黄灯留意，华法林×菠菜触发橙色警惕并附医学免责声明")
    void testNmpaDrugFoodConflictRealTimeLinkage() {
        UserMapper userMapper = Mockito.mock(UserMapper.class);
        UserHealthProfileService healthProfileService = Mockito.mock(UserHealthProfileService.class);
        FoodDishMapper dishMapper = Mockito.mock(FoodDishMapper.class);
        FoodIngredientMapper ingredientMapper = Mockito.mock(FoodIngredientMapper.class);
        DishIngredientRelationService relationService = Mockito.mock(DishIngredientRelationService.class);
        CrossHazardDetectionService crossService = Mockito.mock(CrossHazardDetectionService.class);
        PersonalWarningLogMapper logMapper = Mockito.mock(PersonalWarningLogMapper.class);
        DrugFoodConflictMapper drugMapper = Mockito.mock(DrugFoodConflictMapper.class);

        DlServiceClient offlineClient = new DlServiceClient(false, "http://localhost:8000", 300);
        MlInferenceEngine mlEngine = new MlInferenceEngine(offlineClient);
        mlEngine.init();

        Mockito.when(userMapper.selectById(2L)).thenReturn(
                User.builder().id(2L).username("student_zhang").realName("张同学").role("STUDENT").build());
        Mockito.when(crossService.detectMultiDishCrossHazards(any())).thenReturn(Collections.emptyList());

        DrugFoodConflict levoConflict = DrugFoodConflict.builder()
                .id(1L).conflictCode("DF_015").drugName("左氧氟沙星").drugCategory("抗菌药物")
                .foodKeywords("牛奶、酸奶、乳制品、钙片")
                .mechanism("螯合阻碍吸收").severity("MEDIUM")
                .description("乳制品中钙镁离子与喹诺酮类药物螯合降低吸收。")
                .recommendation("服药与饮用乳制品应至少间隔 2 小时。")
                .sourceReference("NMPA 左氧氟沙星片说明书")
                .build();
        DrugFoodConflict warfarinConflict = DrugFoodConflict.builder()
                .id(2L).conflictCode("DF_001").drugName("华法林").drugCategory("抗凝血药")
                .foodKeywords("菠菜、西兰花、羽衣甘蓝")
                .mechanism("药效拮抗(维生素K)").severity("HIGH")
                .description("富含维生素K的深绿叶菜会拮抗华法林抗凝效果。")
                .recommendation("避免突然大量进食深绿叶菜并定期监测 INR。")
                .sourceReference("NMPA 华法林钠片说明书")
                .build();

        PersonalWarningServiceImpl service = new PersonalWarningServiceImpl(
                userMapper, healthProfileService, dishMapper, ingredientMapper,
                relationService, crossService, mlEngine, drugMapper);
        ReflectionTestUtils.setField(service, "baseMapper", logMapper);

        // 场景A：左氧氟沙星 × 鲜牛奶 (MEDIUM -> YELLOW_CARE)
        Mockito.when(healthProfileService.getByUserId(2L)).thenReturn(
                UserHealthProfile.builder().userId(2L).currentMedications("左氧氟沙星").build());
        Mockito.when(drugMapper.selectList(any())).thenReturn(List.of(levoConflict));
        Mockito.when(dishMapper.selectBatchIds(List.of(10L))).thenReturn(
                List.of(FoodDish.builder().id(10L).dishName("温热鲜奶杯").category("饮品").build()));
        Mockito.when(relationService.getByDishId(10L)).thenReturn(
                List.of(DishIngredientRelation.builder().dishId(10L).ingredientId(10L).isRaw(0).build()));
        Mockito.when(ingredientMapper.selectBatchIds(List.of(10L))).thenReturn(
                List.of(FoodIngredient.builder().id(10L).name("鲜牛奶").category("乳制品")
                        .hazardLevel(0).purineLevel("LOW").glycemicIndex("LOW").commonAllergen(0).build()));

        PersonalCheckDTO dtoMilk = new PersonalCheckDTO();
        dtoMilk.setUserId(2L);
        dtoMilk.setDishIds(List.of(10L));
        PersonalWarningResultVO milkRes = service.evaluatePersonalWarning(dtoMilk);

        assertEquals("YELLOW_CARE", milkRes.getWarningLevel());
        assertNotNull(milkRes.getMatchedDrugConflicts());
        assertEquals(1, milkRes.getMatchedDrugConflicts().size());
        assertEquals("左氧氟沙星", milkRes.getMatchedDrugConflicts().get(0).getDrugName());
        assertNotNull(milkRes.getMedicalDisclaimer());
        assertTrue(milkRes.getMedicalDisclaimer().contains("切勿自行停药"));

        // 场景B：华法林 × 菠菜烧豆干 (HIGH -> ORANGE_WARN)
        Mockito.when(healthProfileService.getByUserId(2L)).thenReturn(
                UserHealthProfile.builder().userId(2L).currentMedications("华法林").build());
        Mockito.when(drugMapper.selectList(any())).thenReturn(List.of(warfarinConflict));
        Mockito.when(dishMapper.selectBatchIds(List.of(11L))).thenReturn(
                List.of(FoodDish.builder().id(11L).dishName("菠菜烧豆干").category("热炒").build()));
        Mockito.when(relationService.getByDishId(11L)).thenReturn(
                List.of(DishIngredientRelation.builder().dishId(11L).ingredientId(11L).isRaw(0).build()));
        Mockito.when(ingredientMapper.selectBatchIds(List.of(11L))).thenReturn(
                List.of(FoodIngredient.builder().id(11L).name("菠菜").category("蔬菜")
                        .hazardLevel(0).purineLevel("LOW").glycemicIndex("LOW").commonAllergen(0).build()));

        PersonalCheckDTO dtoSpinach = new PersonalCheckDTO();
        dtoSpinach.setUserId(2L);
        dtoSpinach.setDishIds(List.of(11L));
        PersonalWarningResultVO spinachRes = service.evaluatePersonalWarning(dtoSpinach);

        assertEquals("ORANGE_WARN", spinachRes.getWarningLevel());
        assertEquals(1, spinachRes.getMatchedDrugConflicts().size());
        assertEquals("HIGH", spinachRes.getMatchedDrugConflicts().get(0).getSeverity());
        assertNotNull(spinachRes.getMedicalDisclaimer());
        ArgumentCaptor<PersonalWarningLog> logCaptor = ArgumentCaptor.forClass(PersonalWarningLog.class);
        Mockito.verify(logMapper, Mockito.times(2)).insert(logCaptor.capture());
        assertNotNull(logCaptor.getValue().getMatchedDrugConflicts());
        assertTrue(logCaptor.getValue().getMatchedDrugConflicts().contains("华法林"));
    }

    @Test
    @DisplayName("测试20：单品天然毒素与后厨 CCP 防控红线应按菜品原料自动精准匹配")
    void testKitchenCcpHazardGuideMatching() {
        FoodDishMapper dishMapper = Mockito.mock(FoodDishMapper.class);
        FoodIngredientMapper ingredientMapper = Mockito.mock(FoodIngredientMapper.class);
        CrossHazardRuleMapper crossRuleMapper = Mockito.mock(CrossHazardRuleMapper.class);
        DishIngredientRelationService relationService = Mockito.mock(DishIngredientRelationService.class);
        CanteenStallService stallService = Mockito.mock(CanteenStallService.class);
        FileStorageService fileStorageService = Mockito.mock(FileStorageService.class);
        FoodHazardControlGuideMapper guideMapper = Mockito.mock(FoodHazardControlGuideMapper.class);

        DlServiceClient offlineClient = new DlServiceClient(false, "http://localhost:8000", 300);
        MlInferenceEngine mlEngine = new MlInferenceEngine(offlineClient);
        mlEngine.init();

        FoodDish beansDish = FoodDish.builder()
                .id(4L).stallId(1L).dishName("干煸四季豆肉沫").category("热炒")
                .cookingMethod("爆炒").storageTemp("保温>60℃").dataDomain("CN").status(1).build();
        Mockito.when(dishMapper.selectById(4L)).thenReturn(beansDish);
        Mockito.when(stallService.getById(1L)).thenReturn(
                CanteenStall.builder().id(1L).stallName("川湘家常热炒档").hygieneScore(BigDecimal.valueOf(92)).build());
        Mockito.when(relationService.getByDishId(4L)).thenReturn(
                List.of(DishIngredientRelation.builder().dishId(4L).ingredientId(20L).isRaw(0).build()));
        Mockito.when(ingredientMapper.selectBatchIds(List.of(20L))).thenReturn(
                List.of(FoodIngredient.builder().id(20L).name("四季豆").category("蔬菜")
                        .hazardLevel(2).purineLevel("LOW").glycemicIndex("LOW").commonAllergen(0).build()));
        Mockito.when(crossRuleMapper.selectList(any())).thenReturn(Collections.emptyList());

        FoodHazardControlGuide beansGuide = FoodHazardControlGuide.builder()
                .id(1L).hazardCode("FHC_001").title("四季豆/扁豆未彻底煮熟中毒")
                .hazardCategory("天然毒素").riskAgent("植物血凝素与皂苷")
                .triggerKeywords("四季豆、扁豆、豆角、芸豆、刀豆").severity("CRITICAL")
                .ccpControlMeasure("沸水焯透或持续焖煮至中心温度≥100℃且持续≥10分钟。")
                .sourceStandard("GB 31654-2021 / CFSA").build();
        FoodHazardControlGuide potatoGuide = FoodHazardControlGuide.builder()
                .id(2L).hazardCode("FHC_002").title("发芽变绿马铃薯龙葵碱中毒")
                .hazardCategory("天然毒素").riskAgent("龙葵碱")
                .triggerKeywords("土豆、马铃薯").severity("HIGH")
                .ccpControlMeasure("严禁采购发芽发青土豆。").sourceStandard("CFSA").build();
        Mockito.when(guideMapper.selectList(any())).thenReturn(List.of(beansGuide, potatoGuide));

        CrossHazardDetectionServiceImpl service = new CrossHazardDetectionServiceImpl(
                dishMapper, ingredientMapper, crossRuleMapper, relationService,
                stallService, mlEngine, fileStorageService, guideMapper);

        List<FoodHazardControlGuide> matched = service.matchHazardGuidesForDish(4L);
        assertEquals(1, matched.size());
        assertEquals("FHC_001", matched.get(0).getHazardCode());

        DishCheckDTO dto = new DishCheckDTO();
        dto.setDishId(4L);
        dto.setCurrentStorageHours(1.5);
        dto.setCurrentEnvTemp(25.0);
        DishSafetyReportVO report = service.inspectDish(dto);
        assertNotNull(report.getMatchedHazardGuides());
        assertEquals(1, report.getMatchedHazardGuides().size());
        assertEquals("FHC_001", report.getMatchedHazardGuides().get(0).getHazardCode());
    }

    @Test
    @DisplayName("测试21：成分特征库扩展字段（GB 7718 致敏原代码与临床风控标签）应联动高血压高钠与料酒双硫仑预警")
    void testEnrichedIngredientAllergenCodeAndClinicalTagsLinkage() {
        UserMapper userMapper = Mockito.mock(UserMapper.class);
        UserHealthProfileService healthProfileService = Mockito.mock(UserHealthProfileService.class);
        FoodDishMapper dishMapper = Mockito.mock(FoodDishMapper.class);
        FoodIngredientMapper ingredientMapper = Mockito.mock(FoodIngredientMapper.class);
        DishIngredientRelationService relationService = Mockito.mock(DishIngredientRelationService.class);
        CrossHazardDetectionService crossService = Mockito.mock(CrossHazardDetectionService.class);
        PersonalWarningLogMapper logMapper = Mockito.mock(PersonalWarningLogMapper.class);
        DrugFoodConflictMapper drugMapper = Mockito.mock(DrugFoodConflictMapper.class);

        DlServiceClient offlineClient = new DlServiceClient(false, "http://localhost:8000", 300);
        MlInferenceEngine mlEngine = new MlInferenceEngine(offlineClient);
        mlEngine.init();

        Mockito.when(userMapper.selectById(3L)).thenReturn(
                User.builder().id(3L).username("teacher_li").realName("李女士").role("TEACHER").build());
        Mockito.when(healthProfileService.getByUserId(3L)).thenReturn(
                UserHealthProfile.builder()
                        .userId(3L)
                        .allergens("坚果")
                        .chronicConditions("高血压")
                        .currentMedications("头孢克肟")
                        .build());
        Mockito.when(dishMapper.selectBatchIds(List.of(20L))).thenReturn(
                List.of(FoodDish.builder().id(20L).dishName("醉香巴旦木鸡丁").category("热炒").build()));
        Mockito.when(relationService.getByDishId(20L)).thenReturn(List.of(
                DishIngredientRelation.builder().dishId(20L).ingredientId(101L).isRaw(0).build(),
                DishIngredientRelation.builder().dishId(20L).ingredientId(102L).isRaw(0).build()));
        Mockito.when(ingredientMapper.selectBatchIds(any())).thenReturn(List.of(
                FoodIngredient.builder()
                        .id(101L).name("巴旦木/扁桃仁").category("坚果谷物")
                        .commonAllergen(1).allergenCode("A08").clinicalTags("树坚果强致敏原,高脂")
                        .hazardLevel(1).purineLevel("LOW").glycemicIndex("LOW").build(),
                FoodIngredient.builder()
                        .id(102L).name("料酒/黄酒调味").category("调味品与油脂")
                        .commonAllergen(0).clinicalTags("含酒精,双硫仑禁忌,高钠")
                        .hazardLevel(1).purineLevel("LOW").glycemicIndex("LOW").build()));
        Mockito.when(crossService.detectMultiDishCrossHazards(any())).thenReturn(Collections.emptyList());
        Mockito.when(drugMapper.selectList(any())).thenReturn(List.of(
                DrugFoodConflict.builder()
                        .id(9L).conflictCode("DF_010").drugName("头孢克肟").drugCategory("抗菌药物")
                        .foodKeywords("酒精、白酒、啤酒").mechanism("双硫仑样反应").severity("HIGH")
                        .description("头孢类与含酒精食物同食可引起严重双硫仑样反应。")
                        .recommendation("用药期间及停药后7日内严禁摄入含酒精食物。")
                        .sourceReference("NMPA 头孢克肟说明书").build()));

        PersonalWarningServiceImpl service = new PersonalWarningServiceImpl(
                userMapper, healthProfileService, dishMapper, ingredientMapper,
                relationService, crossService, mlEngine, drugMapper);
        ReflectionTestUtils.setField(service, "baseMapper", logMapper);

        PersonalCheckDTO dto = new PersonalCheckDTO();
        dto.setUserId(3L);
        dto.setDishIds(List.of(20L));
        PersonalWarningResultVO res = service.evaluatePersonalWarning(dto);

        assertEquals("RED_DANGER", res.getWarningLevel());
        assertTrue(res.getMatchedAllergens().stream().anyMatch(s -> s.contains("A08")),
                "A08 坚果致敏原代码应精确触发坚果过敏拦截");
        assertTrue(res.getMatchedChronicRisks().stream().anyMatch(s -> s.contains("高钠")),
                "高钠临床标签应触发高血压慢病警示");
        assertEquals(1, res.getMatchedDrugConflicts().size(),
                "含酒精临床标签应触发头孢克肟双硫仑药食冲突");
    }

    @Test
    @DisplayName("测试22：配料表 OCR 三库反查与个人健康档案避雷应自动排除 ConText 否定项并命中 GB 2760 添加剂与药食提示")
    void testOcrAuthorityAdditiveLookupAndPersonalHealthVerdict() {
        FoodAdditiveStandardMapper addMapper = Mockito.mock(FoodAdditiveStandardMapper.class);
        FoodHazardControlGuideMapper guideMapper = Mockito.mock(FoodHazardControlGuideMapper.class);
        UserHealthProfileService profileService = Mockito.mock(UserHealthProfileService.class);
        DrugFoodConflictMapper drugMapper = Mockito.mock(DrugFoodConflictMapper.class);

        Mockito.when(addMapper.selectList(any())).thenReturn(List.of(
                FoodAdditiveStandard.builder()
                        .id(1L).cnName("亚硝酸钠").eNumber("E250").functionalClass("护色剂 / 防腐剂")
                        .riskLevel("C").efsaOverexposure("high").efsaAdi("ADI 0.1 mg/kg bw/day")
                        .gb2760MaxSummary("腌腊肉制品类: ≤0.15g/kg").build()));
        Mockito.when(guideMapper.selectList(any())).thenReturn(Collections.emptyList());
        Mockito.when(profileService.getByUserId(2L)).thenReturn(
                UserHealthProfile.builder()
                        .userId(2L).allergens("花生").currentMedications("左氧氟沙星").build());
        Mockito.when(drugMapper.selectList(any())).thenReturn(List.of(
                DrugFoodConflict.builder()
                        .id(1L).conflictCode("DF_015").drugName("左氧氟沙星")
                        .foodKeywords("牛奶、鲜牛奶、乳制品").mechanism("螯合阻碍吸收")
                        .severity("MEDIUM").description("钙离子螯合降低吸收")
                        .recommendation("间隔2小时服用").sourceReference("NMPA").build()));

        CrossHazardDetectionServiceImpl service = new CrossHazardDetectionServiceImpl(
                Mockito.mock(FoodDishMapper.class),
                Mockito.mock(FoodIngredientMapper.class),
                Mockito.mock(CrossHazardRuleMapper.class),
                Mockito.mock(DishIngredientRelationService.class),
                Mockito.mock(CanteenStallService.class),
                Mockito.mock(MlInferenceEngine.class),
                Mockito.mock(FileStorageService.class),
                guideMapper, addMapper, profileService, drugMapper);

        UserContext.setCurrentUserId(2L);
        UserContext.setCurrentUserRole("STUDENT");

        OcrScanResultVO ocr = OcrScanResultVO.builder()
                .detectedIngredients(List.of("鲜牛奶", "亚硝酸钠"))
                .highConcernAdditives(List.of("亚硝酸钠"))
                .matchedAllergenHints(List.of("牛奶/乳制品"))
                .negatedAllergens(List.of("花生"))
                .negatedAdditives(Collections.emptyList())
                .build();

        service.enrichOcrWithAuthorityAndPersonalProfile(ocr);
        assertEquals(1, ocr.getMatchedAdditiveStandards().size());
        assertEquals("E250", ocr.getMatchedAdditiveStandards().get(0).getENumber());
        assertNotNull(ocr.getPersonalHealthCheck());
        assertEquals("CAUTION", ocr.getPersonalHealthCheck().get("verdict"),
                "否定声明的花生不应误触发 AVOID，左氧氟沙星×鲜牛奶应触发 CAUTION");
    }

    @Test
    @DisplayName("测试23：空健康档案防误保存校验、同账号多成员评估与单餐定量控钠汇总")
    void testMultiMemberProfileEvaluationAndEmptyProfileGuard() {
        UserHealthProfileService profileService = Mockito.mock(UserHealthProfileService.class);
        HealthProfileController controller = new HealthProfileController(profileService);

        UserContext.setCurrentUserId(1L);
        UserContext.setCurrentUserRole("ADMIN");
        HealthProfileDTO emptyDto = new HealthProfileDTO();
        emptyDto.setUserId(1L);
        emptyDto.setAllergens(" ");
        assertEquals(400, controller.saveOrUpdate(emptyDto).getCode(), "全空白健康档案应被拦截返回 400");

        // 多成员档案 + 单餐定量营养汇总测试
        UserMapper userMapper = Mockito.mock(UserMapper.class);
        FoodDishMapper dishMapper = Mockito.mock(FoodDishMapper.class);
        FoodIngredientMapper ingredientMapper = Mockito.mock(FoodIngredientMapper.class);
        DishIngredientRelationService relationService = Mockito.mock(DishIngredientRelationService.class);
        CrossHazardDetectionService crossService = Mockito.mock(CrossHazardDetectionService.class);
        PersonalWarningLogMapper logMapper = Mockito.mock(PersonalWarningLogMapper.class);
        DrugFoodConflictMapper drugMapper = Mockito.mock(DrugFoodConflictMapper.class);
        UserHealthMemberMapper memberMapper = Mockito.mock(UserHealthMemberMapper.class);

        DlServiceClient offlineClient = new DlServiceClient(false, "http://localhost:8000", 300);
        MlInferenceEngine mlEngine = new MlInferenceEngine(offlineClient);
        mlEngine.init();

        Mockito.when(userMapper.selectById(2L)).thenReturn(
                User.builder().id(2L).username("student_zhang").realName("张同学").role("STUDENT").build());
        Mockito.when(memberMapper.selectById(10L)).thenReturn(
                UserHealthMember.builder()
                        .id(10L).ownerUserId(2L).memberName("张爸爸").relation("父母")
                        .chronicConditions("高血压").currentMedications("华法林").build());
        Mockito.when(dishMapper.selectBatchIds(List.of(2L))).thenReturn(List.of(
                FoodDish.builder().id(2L).dishName("菠菜烧豆干").category("热炒").dataDomain("CN")
                        .energyKcal(BigDecimal.valueOf(112.0)).proteinG(BigDecimal.valueOf(8.4))
                        .fatG(BigDecimal.valueOf(5.6)).sodiumMg(BigDecimal.valueOf(680.0))
                        .sugarG(BigDecimal.valueOf(1.2)).build()));
        Mockito.when(relationService.getByDishId(2L)).thenReturn(
                List.of(DishIngredientRelation.builder().dishId(2L).ingredientId(1L).isRaw(0).build()));
        Mockito.when(ingredientMapper.selectBatchIds(List.of(1L))).thenReturn(
                List.of(FoodIngredient.builder().id(1L).name("菠菜").category("原料蔬菜")
                        .hazardLevel(0).purineLevel("LOW").glycemicIndex("LOW")
                        .clinicalTags("高草酸,含维生素K,高钾").build()));
        Mockito.when(crossService.detectMultiDishCrossHazards(any())).thenReturn(Collections.emptyList());
        Mockito.when(drugMapper.selectList(any())).thenReturn(List.of(
                DrugFoodConflict.builder().id(1L).conflictCode("DF_001").drugName("华法林")
                        .foodKeywords("菠菜、西兰花").mechanism("药效拮抗").severity("HIGH")
                        .description("维生素K拮抗抗凝").recommendation("保持摄入稳定").sourceReference("NMPA").build()));

        PersonalWarningServiceImpl service = new PersonalWarningServiceImpl(
                userMapper, profileService, dishMapper, ingredientMapper,
                relationService, crossService, mlEngine, drugMapper, memberMapper);
        ReflectionTestUtils.setField(service, "baseMapper", logMapper);

        PersonalCheckDTO dto = new PersonalCheckDTO();
        dto.setUserId(2L);
        dto.setMemberId(10L);
        dto.setDishIds(List.of(2L));

        PersonalWarningResultVO res = service.evaluatePersonalWarning(dto);
        assertEquals("ORANGE_WARN", res.getWarningLevel());
        assertTrue(res.getProfileLabel().contains("张爸爸"));
        assertNotNull(res.getMealNutritionSummary());
        assertEquals(1360.0, ((Number) res.getMealNutritionSummary().get("totalSodiumMg")).doubleValue());
        assertTrue(res.getHealthAdviceList().stream().anyMatch(s -> s.contains("定量控钠提醒")));
    }

    @Test
    @DisplayName("测试24：巡检复核通过应动态回分并触发档口评级升级，复核驳回则自动扣分")
    void testStallHygieneScoreDynamicLinkageOnInspectionAndRectification() {
        HazardInspectionLogMapper inspMapper = Mockito.mock(HazardInspectionLogMapper.class);
        CanteenStallMapper stallMapper = Mockito.mock(CanteenStallMapper.class);
        RedisUtil redisUtil = Mockito.mock(RedisUtil.class);

        MlInspectionServiceImpl service = new MlInspectionServiceImpl(
                Mockito.mock(CrossHazardDetectionService.class),
                Mockito.mock(FoodDishMapper.class),
                stallMapper,
                Mockito.mock(MlInferenceEngine.class),
                inspMapper,
                redisUtil,
                Mockito.mock(ApplicationEventPublisher.class),
                null);
        ReflectionTestUtils.setField(service, "baseMapper", inspMapper);

        CanteenStall stall2 = CanteenStall.builder()
                .id(2L).stallName("潮汕海鲜砂锅粥档")
                .hygieneScore(BigDecimal.valueOf(88.0)).safetyGrade("B").build();
        HazardInspectionLog highLog = HazardInspectionLog.builder()
                .id(201L).stallId(2L).mlPredictedLevel("HIGH_HAZARD")
                .inspectionStatus("SUBMITTED").build();

        Mockito.when(inspMapper.lockForUpdate(201L)).thenReturn(highLog);
        Mockito.when(inspMapper.debits(201L)).thenReturn(
                new HazardInspectionLogMapper.Debits(BigDecimal.valueOf(3), BigDecimal.ZERO));
        Mockito.when(inspMapper.updateById(any(HazardInspectionLog.class))).thenReturn(1);
        Mockito.when(stallMapper.lockForInspection(2L)).thenReturn(stall2);
        Mockito.when(stallMapper.updateById(any(CanteenStall.class))).thenReturn(1);

        UserContext.setCurrentUserId(1L);
        UserContext.setCurrentUserRole("ADMIN");

        assertTrue(service.updateRectification(201L, "RECTIFIED", "现场核验合格"));
        assertEquals(0, stall2.getHygieneScore().compareTo(BigDecimal.valueOf(90.0)));
        assertEquals("A", stall2.getSafetyGrade(), "88.0 + 2.0 达 90.0 后应自动升为 A 级");

        // 再模拟一条驳回工单扣 1.0 分 -> 89.0 (B 级)
        HazardInspectionLog pendingLog = HazardInspectionLog.builder()
                .id(202L).stallId(2L).mlPredictedLevel("MEDIUM_RISK")
                .inspectionStatus("SUBMITTED").build();
        Mockito.when(inspMapper.lockForUpdate(202L)).thenReturn(pendingLog);
        assertTrue(service.updateRectification(202L, "REJECTED", "台账不完整退回"));
        assertEquals(0, stall2.getHygieneScore().compareTo(BigDecimal.valueOf(89.0)));
        assertEquals("B", stall2.getSafetyGrade());
    }

    @Test
    @DisplayName("测试25：自定义手输过敏原（口语前后缀与别名簇）应精准拦截，且“无”不得误报无蔗糖菜品")
    void testCustomAllergenNormalizationAliasesAndNoFalsePositiveOnWu() {
        UserMapper userMapper = Mockito.mock(UserMapper.class);
        UserHealthProfileService profileService = Mockito.mock(UserHealthProfileService.class);
        FoodDishMapper dishMapper = Mockito.mock(FoodDishMapper.class);
        FoodIngredientMapper ingredientMapper = Mockito.mock(FoodIngredientMapper.class);
        DishIngredientRelationService relationService = Mockito.mock(DishIngredientRelationService.class);
        CrossHazardDetectionService crossService = Mockito.mock(CrossHazardDetectionService.class);
        PersonalWarningLogMapper logMapper = Mockito.mock(PersonalWarningLogMapper.class);

        DlServiceClient offlineClient = new DlServiceClient(false, "http://localhost:8000", 300);
        MlInferenceEngine mlEngine = new MlInferenceEngine(offlineClient);
        mlEngine.init();

        Mockito.when(userMapper.selectById(3L)).thenReturn(
                User.builder().id(3L).username("teacher_li").realName("李女士").role("TEACHER").build());
        Mockito.when(crossService.detectMultiDishCrossHazards(any())).thenReturn(Collections.emptyList());

        PersonalWarningServiceImpl service = new PersonalWarningServiceImpl(
                userMapper, profileService, dishMapper, ingredientMapper, relationService, crossService, mlEngine);
        ReflectionTestUtils.setField(service, "baseMapper", logMapper);

        // 场景A：allergens="无" 搭配 "无蔗糖气泡柠檬茶" 不得把“无”当成过敏原误报
        Mockito.when(profileService.getByUserId(3L)).thenReturn(
                UserHealthProfile.builder().userId(3L).allergens("无").build());
        Mockito.when(dishMapper.selectBatchIds(List.of(677L))).thenReturn(
                List.of(FoodDish.builder().id(677L).dishName("无蔗糖气泡柠檬茶").category("饮品").build()));
        Mockito.when(relationService.getByDishId(677L)).thenReturn(
                List.of(DishIngredientRelation.builder().dishId(677L).ingredientId(100L).isRaw(0).build()));
        Mockito.when(ingredientMapper.selectBatchIds(List.of(100L))).thenReturn(
                List.of(FoodIngredient.builder().id(100L).name("柠檬/青柠").category("水果与饮品")
                        .hazardLevel(0).purineLevel("LOW").glycemicIndex("LOW").commonAllergen(0).build()));

        PersonalCheckDTO dtoWu = new PersonalCheckDTO();
        dtoWu.setUserId(3L);
        dtoWu.setDishIds(List.of(677L));
        PersonalWarningResultVO resWu = service.evaluatePersonalWarning(dtoWu);
        assertTrue(resWu.getMatchedAllergens().isEmpty(), "过敏原填“无”不得误报无蔗糖菜品");

        // 场景B：自定义手输“对芒果过敏, 奇异果, 番茄”应清洗前后缀并按别名准确命中“芒果”和“西红柿”
        Mockito.when(profileService.getByUserId(3L)).thenReturn(
                UserHealthProfile.builder().userId(3L).allergens("对芒果过敏, 奇异果, 番茄").build());
        Mockito.when(dishMapper.selectBatchIds(List.of(676L))).thenReturn(
                List.of(FoodDish.builder().id(676L).dishName("冰镇杨枝甘露果饮").category("饮品").build()));
        Mockito.when(relationService.getByDishId(676L)).thenReturn(
                List.of(DishIngredientRelation.builder().dishId(676L).ingredientId(201L).isRaw(1).build()));
        Mockito.when(ingredientMapper.selectBatchIds(List.of(201L))).thenReturn(
                List.of(FoodIngredient.builder().id(201L).name("芒果").category("水果与饮品")
                        .hazardLevel(1).purineLevel("LOW").glycemicIndex("MEDIUM").commonAllergen(1).build()));

        PersonalCheckDTO dtoMango = new PersonalCheckDTO();
        dtoMango.setUserId(3L);
        dtoMango.setDishIds(List.of(676L));
        PersonalWarningResultVO resMango = service.evaluatePersonalWarning(dtoMango);
        assertEquals("RED_DANGER", resMango.getWarningLevel());
        assertTrue(resMango.getMatchedAllergens().stream().anyMatch(s -> s.contains("芒果")),
                "自定义输入“对芒果过敏”必须精准拦截含芒果菜品");
    }

    @Test
    @DisplayName("测试26：普通账号家庭成员档案限制最多 10 份，管理员不受数量限制")
    void testFamilyMemberLimitForNonAdminAndUnlimitedForAdmin() {
        UserHealthProfileService profileService = Mockito.mock(UserHealthProfileService.class);
        UserHealthMemberMapper memberMapper = Mockito.mock(UserHealthMemberMapper.class);
        UserMapper userMapper = Mockito.mock(UserMapper.class);
        HealthProfileController controller = new HealthProfileController(profileService, memberMapper, userMapper);

        Mockito.when(userMapper.lockAccount(2L)).thenReturn(2L);
        Mockito.when(memberMapper.insert(any(UserHealthMember.class))).thenReturn(1);
        Mockito.when(memberMapper.selectCount(any())).thenReturn(10L);

        HealthMemberDTO dto = new HealthMemberDTO();
        dto.setOwnerUserId(2L);
        dto.setMemberName("第11位成员");
        dto.setRelation("家庭成员");
        dto.setAllergens("花生");

        // 普通用户已满 10 份时拦截返回 400
        UserContext.setCurrentUserId(2L);
        UserContext.setCurrentUserRole("STUDENT");
        assertEquals(400, controller.saveMember(dto).getCode());

        // Only the owner's own household is exempt from the count limit.
        UserContext.setCurrentUserId(1L);
        UserContext.setCurrentUserRole("ADMIN");
        assertEquals(403, controller.saveMember(dto).getCode());
        Mockito.verify(memberMapper, Mockito.never()).insert(any(UserHealthMember.class));
        dto.setOwnerUserId(1L);
        Mockito.when(userMapper.lockAccount(1L)).thenReturn(1L);
        assertEquals(200, controller.saveMember(dto).getCode());
    }

    @Test
    @DisplayName("测试27：现场语义研判真实档口画像聚合、后厨CCP红线匹配与一键转派待整改工单联动扣分")
    void testOnSiteEvaluationProfileCcpGuidesAndWorkOrderCreation() {
        FoodDishMapper dishMapper = Mockito.mock(FoodDishMapper.class);
        CanteenStallMapper stallMapper = Mockito.mock(CanteenStallMapper.class);
        HazardInspectionLogMapper inspMapper = Mockito.mock(HazardInspectionLogMapper.class);
        FoodHazardControlGuideMapper guideMapper = Mockito.mock(FoodHazardControlGuideMapper.class);
        RedisUtil redisUtil = Mockito.mock(RedisUtil.class);
        ApplicationEventPublisher publisher = Mockito.mock(ApplicationEventPublisher.class);

        DlServiceClient offlineClient = new DlServiceClient(false, "http://localhost:8000", 300);
        MlInferenceEngine mlEngine = new MlInferenceEngine(offlineClient);
        mlEngine.init();

        MlInspectionServiceImpl service = new MlInspectionServiceImpl(
                Mockito.mock(CrossHazardDetectionService.class),
                dishMapper,
                stallMapper,
                mlEngine,
                inspMapper,
                redisUtil,
                publisher,
                null,
                null,
                guideMapper);
        ReflectionTestUtils.setField(service, "baseMapper", inspMapper);

        CanteenStall stall1 = CanteenStall.builder()
                .id(1L).stallName("川湘家常热炒档").canteenName("第一食堂")
                .dataDomain("CN").hygieneScore(BigDecimal.valueOf(91.0)).safetyGrade("A").build();
        FoodDish beansDish = FoodDish.builder()
                .id(4L).stallId(1L).dishName("干煸四季豆肉沫").category("热炒")
                .storageTemp("保温>60℃").status(1).dataDomain("CN").build();

        Mockito.when(stallMapper.selectById(1L)).thenReturn(stall1);
        Mockito.when(dishMapper.selectList(any())).thenReturn(List.of(beansDish));
        Mockito.when(dishMapper.selectById(4L)).thenReturn(beansDish);
        Mockito.when(inspMapper.profileHistory(1L)).thenReturn(List.of(
                HazardInspectionLog.builder()
                        .id(10L).stallId(1L).dishId(4L).mlPredictedLevel("HIGH_HAZARD")
                        .compositeRiskScore(BigDecimal.valueOf(84.0)).inspectionStatus("PENDING")
                        .createTime(java.time.LocalDateTime.now().minusDays(3)).build(),
                HazardInspectionLog.builder()
                        .id(11L).stallId(1L).dishId(4L).mlPredictedLevel("SAFE")
                        .compositeRiskScore(BigDecimal.valueOf(12.0)).inspectionStatus("DISMISSED")
                        .createTime(java.time.LocalDateTime.now().minusDays(10)).build()
        ));

        UserContext.setCurrentUserId(1L);
        UserContext.setCurrentUserRole("ADMIN");
        Map<String, Object> profile = service.getStallInspectionProfile(1L);
        assertEquals(2, profile.get("prevInspections"));
        assertEquals(1, profile.get("prevHighRiskCount"));
        assertEquals(1, profile.get("openOrderCount"));
        assertEquals(48.0, ((Number) profile.get("prevAvgRiskScore")).doubleValue());
        assertEquals(0.5, ((Number) profile.get("prevCriticalRate")).doubleValue());

        // 后厨 CCP 红线自动匹配
        FoodHazardControlGuide beansGuide = FoodHazardControlGuide.builder()
                .id(1L).hazardCode("FHC_001").title("四季豆/扁豆未彻底煮熟中毒")
                .hazardCategory("天然毒素").riskAgent("植物血凝素与皂苷")
                .triggerKeywords("四季豆、扁豆、豆角").severity("CRITICAL")
                .ccpControlMeasure("持续焖煮至中心温度≥100℃且持续≥10分钟").sourceStandard("GB 31654-2021").build();
        Mockito.when(guideMapper.selectList(any())).thenReturn(List.of(beansGuide));

        StallInspectionCheckDTO evalDto = new StallInspectionCheckDTO();
        evalDto.setStallId(1L);
        evalDto.setDishName("干煸四季豆肉沫");
        evalDto.setViolationText("扁豆四季豆未充分烧熟煮透且生熟砧板交叉污染");
        MlPredictionResultVO evalRes = service.evaluateStallInspection(evalDto);
        assertEquals("HIGH_HAZARD", evalRes.getPredictedLevel());
        assertNotNull(evalRes.getMatchedCcpGuides());
        assertEquals(1, evalRes.getMatchedCcpGuides().size());
        assertEquals("FHC_001", evalRes.getMatchedCcpGuides().get(0).getHazardCode());

        // 转单需服务端复算。单独模拟在线高置信度结果，离线规则另测待核验分支。
        MlInferenceEngine onlineEngine = Mockito.mock(MlInferenceEngine.class);
        Mockito.when(onlineEngine.predictStallInspection(any())).thenReturn(MlPredictionResultVO.builder()
                .predictedLevel("HIGH_HAZARD").riskScore(86.0).confidence(0.91).needsHumanReview(false).build());
        MlInspectionServiceImpl onlineService = new MlInspectionServiceImpl(
                Mockito.mock(CrossHazardDetectionService.class), dishMapper, stallMapper, onlineEngine,
                inspMapper, redisUtil, publisher, null, null, guideMapper);
        Mockito.when(stallMapper.lockForInspection(1L)).thenReturn(stall1);
        Mockito.when(stallMapper.updateById(any(CanteenStall.class))).thenReturn(1);
        Mockito.when(inspMapper.insert(any(HazardInspectionLog.class))).thenAnswer(inv -> {
            HazardInspectionLog arg = inv.getArgument(0);
            arg.setId(501L);
            return 1;
        });
        StallInspectionWorkOrderDTO woDto = new StallInspectionWorkOrderDTO();
        woDto.setStallId(1L);
        woDto.setDishId(4L);
        woDto.setDishName("干煸四季豆肉沫");
        woDto.setViolationText("四季豆未煮透且生熟混用");
        woDto.setPredictedLevel("HIGH_HAZARD");
        woDto.setRiskScore(86.0);
        woDto.setConfidence(0.91);
        woDto.setMatchedGuideCodes(List.of("FHC_001"));

        Map<String, Object> created = onlineService.createWorkOrderFromEvaluation(woDto);
        assertEquals(501L, created.get("inspectionId"));
        assertEquals("PENDING", created.get("inspectionStatus"));
        assertEquals(0, stall1.getHygieneScore().compareTo(BigDecimal.valueOf(88.0)));
        assertEquals("B", stall1.getSafetyGrade());
        Mockito.verify(publisher).publishEvent(any(HighRiskInspectionEvent.class));

        // 商户越权替其他档口转派工单必须被拦截
        UserContext.setCurrentUserId(4L);
        UserContext.setCurrentUserRole("STALL_STAFF");
        UserContext.setCurrentStallId(2L);
        assertThrows(AccessDeniedException.class, () -> service.createWorkOrderFromEvaluation(woDto));
    }

    @Test
    @DisplayName("测试28：AI存疑复核台仅限管理员终审、误报自动豁免回分、漏报重开扣分及批量排雷扣分联动")
    void testAiReviewAdminOnlyAndWorkOrderHygieneSync() {
        AiPolicyConfigMapper policyMapper = Mockito.mock(AiPolicyConfigMapper.class);
        AiReviewFeedbackMapper feedbackMapper = Mockito.mock(AiReviewFeedbackMapper.class);
        HazardInspectionLogMapper inspMapper = Mockito.mock(HazardInspectionLogMapper.class);
        FoodDishMapper dishMapper = Mockito.mock(FoodDishMapper.class);
        CanteenStallMapper stallMapper = Mockito.mock(CanteenStallMapper.class);
        UserMapper userMapper = Mockito.mock(UserMapper.class);
        CrossHazardDetectionService crossService = Mockito.mock(CrossHazardDetectionService.class);
        MlInferenceEngine mlEngine = new MlInferenceEngine();
        RedisUtil redisUtil = Mockito.mock(RedisUtil.class);
        ApplicationEventPublisher publisher = Mockito.mock(ApplicationEventPublisher.class);

        AiGovernanceServiceImpl govService = new AiGovernanceServiceImpl(
                policyMapper, feedbackMapper, inspMapper, dishMapper, stallMapper,
                userMapper, crossService, mlEngine, redisUtil, publisher);

        // 1. STALL_STAFF 即便操作本人档口也不得终审 AI 复核定案
        UserContext.setCurrentUserId(4L);
        UserContext.setCurrentUserRole("STALL_STAFF");
        UserContext.setCurrentStallId(2L);
        AiReviewSubmitDTO staffReview = new AiReviewSubmitDTO();
        staffReview.setInspectionId(301L);
        staffReview.setHumanVerdict("FALSE_POSITIVE");
        staffReview.setCorrectedLevel("SAFE");
        assertThrows(AccessDeniedException.class, () -> govService.submitReviewFeedback(staffReview));

        // 2. ADMIN 判定 PENDING 高危预警为 FALSE_POSITIVE (LOW_RISK) -> 工单自动豁免 DISMISSED 且档口卫生分 +3.0 回补升级 A
        UserContext.setCurrentUserId(1L);
        UserContext.setCurrentUserRole("ADMIN");
        UserContext.setCurrentStallId(null);

        CanteenStall stall2 = CanteenStall.builder()
                .id(2L).stallName("粤式烧腊与海鲜茶档")
                .hygieneScore(BigDecimal.valueOf(87.5)).safetyGrade("B").build();
        HazardInspectionLog pendingHigh = HazardInspectionLog.builder()
                .id(301L).dishId(6L).stallId(2L)
                .mlPredictedLevel("HIGH_HAZARD")
                .compositeRiskScore(BigDecimal.valueOf(83.0))
                .inspectionStatus("PENDING").build();
        Mockito.when(inspMapper.lockForUpdate(301L)).thenReturn(pendingHigh);
        Mockito.when(inspMapper.debits(301L)).thenReturn(
                new HazardInspectionLogMapper.Debits(BigDecimal.valueOf(3), BigDecimal.ZERO));
        Mockito.when(stallMapper.lockForInspection(2L)).thenReturn(stall2);
        Mockito.when(feedbackMapper.selectOne(any())).thenReturn(null);
        Mockito.when(stallMapper.updateById(any(CanteenStall.class))).thenReturn(1);
        Mockito.when(inspMapper.updateById(any(HazardInspectionLog.class))).thenReturn(1);
        Mockito.when(feedbackMapper.insert(any(AiReviewFeedback.class))).thenReturn(1);

        AiReviewSubmitDTO fpDto = new AiReviewSubmitDTO();
        Mockito.when(inspMapper.reviewVersion(anyLong())).thenReturn("a".repeat(64));
        Mockito.when(inspMapper.rememberReview(anyString(), anyLong(), anyString(), anyString())).thenReturn(1);
        fpDto.setExpectedVersion("a".repeat(64));
        fpDto.setRequestId("review-fp");
        fpDto.setInspectionId(301L);
        fpDto.setHumanVerdict("FALSE_POSITIVE");
        fpDto.setCorrectedLevel("LOW_RISK");
        fpDto.setReviewNote("现场核验已充分焯水，属工艺豁免");
        fpDto.setSyncWorkOrder(true);

        govService.submitReviewFeedback(fpDto);
        assertEquals("DISMISSED", pendingHigh.getInspectionStatus());
        assertTrue(pendingHigh.getRectificationRemark().contains("AI复核误报豁免"));
        assertEquals(0, stall2.getHygieneScore().compareTo(BigDecimal.valueOf(90.5)));
        assertEquals("A", stall2.getSafetyGrade());

        // 3. ADMIN 判定已豁免工单为 FALSE_NEGATIVE (HIGH_HAZARD) -> 重开为 PENDING、扣 3.0 分回 B 级并触发高危通告
        HazardInspectionLog dismissedLog = HazardInspectionLog.builder()
                .id(302L).dishId(6L).stallId(2L)
                .mlPredictedLevel("LOW_RISK")
                .compositeRiskScore(BigDecimal.valueOf(32.0))
                .inspectionStatus("DISMISSED").build();
        Mockito.when(inspMapper.lockForUpdate(302L)).thenReturn(dismissedLog);
        Mockito.when(dishMapper.selectById(6L)).thenReturn(
                FoodDish.builder().id(6L).stallId(2L).dishName("广式腊味煲仔饭").build());

        AiReviewSubmitDTO fnDto = new AiReviewSubmitDTO();
        fnDto.setExpectedVersion("a".repeat(64));
        fnDto.setRequestId("review-fn");
        fnDto.setInspectionId(302L);
        fnDto.setHumanVerdict("FALSE_NEGATIVE");
        fnDto.setCorrectedLevel("HIGH_HAZARD");
        fnDto.setReviewNote("复查发现冷柜温控漂移超标");
        fnDto.setSyncWorkOrder(true);

        govService.submitReviewFeedback(fnDto);
        assertEquals("PENDING", dismissedLog.getInspectionStatus());
        assertTrue(dismissedLog.getRectificationRemark().contains("AI复核漏报转整改"));
        assertEquals(0, stall2.getHygieneScore().compareTo(BigDecimal.valueOf(87.5)));
        assertEquals("B", stall2.getSafetyGrade());
        Mockito.verify(publisher).publishEvent(any(HighRiskInspectionEvent.class));
    }

    @Test
    @DisplayName("测试29：菜品防瞎填分级校验（反乱码/防凑数/花生致敏原红线/鱼香豁免/西红柿同义词/营养5字段自动估算）")
    void testDishAntiJunkTieredValidationAndNutritionAutoEstimate() {
        CanteenStallMapper stallMapper = Mockito.mock(CanteenStallMapper.class);
        FoodDishMapper dishMapper = Mockito.mock(FoodDishMapper.class);
        FoodIngredientMapper ingMapper = Mockito.mock(FoodIngredientMapper.class);
        FoodHazardControlGuideMapper guideMapper = Mockito.mock(FoodHazardControlGuideMapper.class);

        Mockito.when(stallMapper.selectById(1L)).thenReturn(
                CanteenStall.builder().id(1L).stallName("川湘家常热炒档").dataDomain("CN").build());
        Mockito.when(dishMapper.selectCount(any())).thenReturn(0L);
        Mockito.when(guideMapper.selectList(any())).thenReturn(Collections.emptyList());

        FoodIngredient salt = FoodIngredient.builder().id(1L).name("食用盐").category("调味品与油脂").clinicalTags("高钠").build();
        FoodIngredient tomato = FoodIngredient.builder().id(2L).name("番茄").category("原料蔬菜").build();
        FoodIngredient egg = FoodIngredient.builder().id(3L).name("鸡蛋").category("蛋类").commonAllergen(1).allergenCode("A03").build();
        FoodIngredient pork = FoodIngredient.builder().id(4L).name("猪里脊肉").category("肉禽蛋奶").build();
        FoodIngredient carrot = FoodIngredient.builder().id(5L).name("胡萝卜").category("原料蔬菜").build();
        FoodIngredient peanut = FoodIngredient.builder().id(6L).name("花生米").category("坚果谷物").commonAllergen(1).allergenCode("A05").build();

        DishQualityValidator validator = new DishQualityValidator(stallMapper, dishMapper, ingMapper, guideMapper);

        // 1. 乱码菜名 + 仅选 1 项食用盐凑数 -> 必须被红线拦截
        Mockito.when(ingMapper.selectBatchIds(any())).thenReturn(List.of(salt));
        DishCreateDTO junkDto = new DishCreateDTO();
        junkDto.setStallId(1L);
        junkDto.setDishName("asdfgh123");
        junkDto.setCategory("热炒");
        junkDto.setCookingMethod("随便");
        junkDto.setStorageTemp("xxx");
        junkDto.setPrice(BigDecimal.valueOf(9999));
        DishCreateDTO.IngredientItem saltItem = new DishCreateDTO.IngredientItem();
        saltItem.setIngredientId(1L);
        saltItem.setProportion("主料");
        junkDto.setIngredients(List.of(saltItem));

        DishValidationResultVO junkRes = validator.validateAndEstimate(junkDto, null);
        assertFalse(junkRes.isValid());
        assertTrue(junkRes.getHardErrors().size() >= 4, "乱码/凑数/离谱价格/无效工艺应全部触发红线拦截");

        // 2. 菜名含「花生」但配方未选花生 -> 红线拦截防止致敏原漏报
        Mockito.when(ingMapper.selectBatchIds(any())).thenReturn(List.of(pork, salt));
        DishCreateDTO missingAllergenDto = new DishCreateDTO();
        missingAllergenDto.setStallId(1L);
        missingAllergenDto.setDishName("宫保花生鸡丁");
        missingAllergenDto.setCategory("热炒");
        missingAllergenDto.setCookingMethod("爆炒");
        missingAllergenDto.setStorageTemp("保温>60℃");
        missingAllergenDto.setPrice(BigDecimal.valueOf(15.0));
        missingAllergenDto.setShelfLifeHours(4);
        DishCreateDTO.IngredientItem porkItem = new DishCreateDTO.IngredientItem();
        porkItem.setIngredientId(4L);
        missingAllergenDto.setIngredients(List.of(porkItem, saltItem));

        DishValidationResultVO missingRes = validator.validateAndEstimate(missingAllergenDto, null);
        assertFalse(missingRes.isValid());
        assertTrue(missingRes.getHardErrors().stream().anyMatch(e -> e.contains("花生")));

        // 3. 传统菜名「鱼香肉丝」（不含鱼）应豁免不误杀
        Mockito.when(ingMapper.selectBatchIds(any())).thenReturn(List.of(pork, carrot, salt));
        DishCreateDTO yuxiangDto = new DishCreateDTO();
        yuxiangDto.setStallId(1L);
        yuxiangDto.setDishName("鱼香肉丝");
        yuxiangDto.setCategory("热炒");
        yuxiangDto.setCookingMethod("爆炒");
        yuxiangDto.setStorageTemp("保温>60℃");
        yuxiangDto.setPrice(BigDecimal.valueOf(14.0));
        yuxiangDto.setShelfLifeHours(4);
        DishCreateDTO.IngredientItem carrotItem = new DishCreateDTO.IngredientItem();
        carrotItem.setIngredientId(5L);
        yuxiangDto.setIngredients(List.of(porkItem, carrotItem, saltItem));

        DishValidationResultVO yuxiangRes = validator.validateAndEstimate(yuxiangDto, null);
        assertTrue(yuxiangRes.isValid(), "鱼香肉丝应走传统菜名豁免，不应要求含鱼");

        // 4. 同义词「西红柿炒蛋」搭配 番茄 + 鸡蛋 + 盐 -> 自动通过且估算 5 项定量营养值
        Mockito.when(ingMapper.selectBatchIds(any())).thenReturn(List.of(tomato, egg, salt));
        DishCreateDTO tomatoEggDto = new DishCreateDTO();
        tomatoEggDto.setStallId(1L);
        tomatoEggDto.setDishName("西红柿炒蛋");
        tomatoEggDto.setCategory("热炒");
        tomatoEggDto.setCookingMethod("爆炒");
        tomatoEggDto.setStorageTemp("保温>60℃");
        tomatoEggDto.setPrice(BigDecimal.valueOf(10.0));
        tomatoEggDto.setShelfLifeHours(4);
        DishCreateDTO.IngredientItem tomatoItem = new DishCreateDTO.IngredientItem();
        tomatoItem.setIngredientId(2L);
        DishCreateDTO.IngredientItem eggItem = new DishCreateDTO.IngredientItem();
        eggItem.setIngredientId(3L);
        tomatoEggDto.setIngredients(List.of(tomatoItem, eggItem, saltItem));

        DishValidationResultVO teRes = validator.validateAndEstimate(tomatoEggDto, null);
        assertTrue(teRes.isValid(), "西红柿与番茄同义词等价应直接放行");
        assertTrue(teRes.getSoftWarnings().isEmpty());
        assertNotNull(teRes.getEstimatedNutrition().get("energyKcal"));
        assertTrue(((Number) teRes.getEstimatedNutrition().get("sodiumMg")).doubleValue() > 500.0);
        assertTrue(teRes.getMatchedAllergens().stream().anyMatch(a -> a.contains("A03")));

        // 5. 生鲜未熟原料常温存放超 4 小时应硬性拦截
        DishCreateDTO rawHotDto = new DishCreateDTO();
        rawHotDto.setStallId(1L);
        rawHotDto.setDishName("凉拌花生时蔬");
        rawHotDto.setCategory("凉拌菜");
        rawHotDto.setCookingMethod("凉拌");
        rawHotDto.setStorageTemp("常温现制现售");
        rawHotDto.setPrice(BigDecimal.valueOf(8.0));
        rawHotDto.setShelfLifeHours(8);
        DishCreateDTO.IngredientItem peanutRaw = new DishCreateDTO.IngredientItem();
        peanutRaw.setIngredientId(6L);
        peanutRaw.setIsRaw(1);
        Mockito.when(ingMapper.selectBatchIds(any())).thenReturn(List.of(peanut, carrot));
        rawHotDto.setIngredients(List.of(peanutRaw, carrotItem));
        DishValidationResultVO rawRes = validator.validateAndEstimate(rawHotDto, null);
        assertFalse(rawRes.isValid());
        assertTrue(rawRes.getHardErrors().stream().anyMatch(e -> e.contains("常温")));
    }

    @Test
    @DisplayName("测试30：商户提交新菜进入待监管审核(status=2)、禁止商户自审上架，且支持在线编辑补录")
    void testMerchantPendingAuditWorkflowAndDishOnlineEdit() {
        DishIngredientRelationService relService = Mockito.mock(DishIngredientRelationService.class);
        FoodDishMapper dishMapper = Mockito.mock(FoodDishMapper.class);
        FoodIngredientService ingService = Mockito.mock(FoodIngredientService.class);
        RedisUtil redisUtil = Mockito.mock(RedisUtil.class);
        CanteenStallMapper stallMapper = Mockito.mock(CanteenStallMapper.class);
        FoodIngredientMapper ingMapper = Mockito.mock(FoodIngredientMapper.class);

        DishQualityValidator validator = new DishQualityValidator(stallMapper, dishMapper, ingMapper, null);
        FoodDishServiceImpl dishService = new FoodDishServiceImpl(relService, dishMapper, ingService, redisUtil, null, validator);
        ReflectionTestUtils.setField(dishService, "baseMapper", dishMapper);

        Mockito.when(stallMapper.selectById(1L)).thenReturn(
                CanteenStall.builder().id(1L).stallName("川湘家常热炒档").dataDomain("CN").build());
        Mockito.when(dishMapper.selectStallDomain(1L)).thenReturn("CN");
        Mockito.when(dishMapper.selectCount(any())).thenReturn(0L);
        Mockito.when(ingMapper.selectBatchIds(any())).thenReturn(List.of(
                FoodIngredient.builder().id(2L).name("番茄").category("原料蔬菜").build(),
                FoodIngredient.builder().id(3L).name("鸡蛋").category("蛋类").commonAllergen(1).allergenCode("A03").build()
        ));
        Mockito.when(dishMapper.insert(any(FoodDish.class))).thenAnswer(inv -> {
            FoodDish d = inv.getArgument(0);
            d.setId(901L);
            return 1;
        });

        DishCreateDTO.IngredientItem i1 = new DishCreateDTO.IngredientItem();
        i1.setIngredientId(2L);
        i1.setProportion("主料(55%)");
        DishCreateDTO.IngredientItem i2 = new DishCreateDTO.IngredientItem();
        i2.setIngredientId(3L);
        i2.setProportion("主料(45%)");

        DishCreateDTO dto = new DishCreateDTO();
        dto.setStallId(1L);
        dto.setDishName("招牌番茄滑蛋");
        dto.setCategory("热炒");
        dto.setCookingMethod("爆炒");
        dto.setStorageTemp("保温>60℃");
        dto.setPrice(BigDecimal.valueOf(11.0));
        dto.setShelfLifeHours(4);
        dto.setIngredients(List.of(i1, i2));

        // 1. STALL_STAFF 提交新菜 -> 自动落为 status = 2 (待监管审核) 且自动填充定量营养
        UserContext.setCurrentUserId(4L);
        UserContext.setCurrentUserRole("STALL_STAFF");
        UserContext.setCurrentStallId(1L);
        FoodDish created = dishService.createDishWithIngredients(dto);
        assertEquals(2, created.getStatus(), "商户提交的新菜品必须先进入待监管审核(status=2)");
        assertNotNull(created.getEnergyKcal());
        assertNotNull(created.getSodiumMg());

        // 2. STALL_STAFF 不得把待审核菜品自审上架 (2 -> 1 返回 403)，ADMIN 可以批准上架 (2 -> 1 返回 200)
        FoodDishService mockDishSvc = Mockito.mock(FoodDishService.class);
        DishController controller = new DishController(mockDishSvc);
        Mockito.when(mockDishSvc.getById(901L)).thenReturn(created);
        assertEquals(403, controller.updateStatus(901L, 1).getCode(), "商户不可自审上架待审核菜品");

        UserContext.setCurrentUserId(1L);
        UserContext.setCurrentUserRole("ADMIN");
        UserContext.setCurrentStallId(null);
        Mockito.when(mockDishSvc.updateStatusAndEvict(901L, 1)).thenReturn(true);
        assertEquals(200, controller.updateStatus(901L, 1).getCode(), "监管管理员应可批准上架");

        // 3. 在线编辑补录菜品与配方 -> 更新营养值、替换配方关联、商户驳回后可重新提审 (0 -> 2)
        FoodDish offlineDish = FoodDish.builder()
                .id(902L).stallId(1L).dishName("旧菜名").status(0).dataDomain("CN").build();
        Mockito.when(dishMapper.selectById(902L)).thenReturn(offlineDish);
        Mockito.when(dishMapper.updateById(any(FoodDish.class))).thenReturn(1);

        UserContext.setCurrentUserId(4L);
        UserContext.setCurrentUserRole("STALL_STAFF");
        UserContext.setCurrentStallId(1L);
        dto.setEnergyKcal(BigDecimal.valueOf(132.5));
        dto.setResubmitForAudit(true);

        FoodDish edited = dishService.updateDishWithIngredients(902L, dto);
        assertEquals("招牌番茄滑蛋", edited.getDishName());
        assertEquals(0, edited.getEnergyKcal().compareTo(BigDecimal.valueOf(132.5)));
        assertEquals(2, edited.getStatus(), "商户补录已下架菜品并勾选重新提审应流转为待监管审核(2)");
        Mockito.verify(relService).remove(any());
        Mockito.verify(relService, Mockito.atLeast(2)).save(any(DishIngredientRelation.class));
    }

    @Test
    @DisplayName("测试31：OCR配料智能对齐成分库与CSV批量导菜统一防瞎填质检预检及提交")
    void testOcrIngredientMatchAndCsvBatchImportPipeline() {
        CanteenStallMapper stallMapper = Mockito.mock(CanteenStallMapper.class);
        FoodDishMapper dishMapper = Mockito.mock(FoodDishMapper.class);
        FoodIngredientMapper ingMapper = Mockito.mock(FoodIngredientMapper.class);
        DishIngredientRelationService relService = Mockito.mock(DishIngredientRelationService.class);
        FoodIngredientService ingService = Mockito.mock(FoodIngredientService.class);
        RedisUtil redisUtil = Mockito.mock(RedisUtil.class);

        CanteenStall stall1 = CanteenStall.builder().id(1L).stallName("川湘家常热炒档").dataDomain("CN").build();
        FoodIngredient tomato = FoodIngredient.builder().id(2L).name("番茄").category("原料蔬菜").build();
        FoodIngredient egg = FoodIngredient.builder().id(3L).name("鸡蛋").category("蛋类").commonAllergen(1).allergenCode("A03").build();
        FoodIngredient salt = FoodIngredient.builder().id(1L).name("食用盐").category("调味品与油脂").clinicalTags("高钠").build();
        FoodIngredient nitrite = FoodIngredient.builder().id(20L).name("亚硝酸钠").category("食品添加剂").additiveENumber("E250").build();

        Mockito.when(stallMapper.selectList(any())).thenReturn(List.of(stall1));
        Mockito.when(stallMapper.selectById(1L)).thenReturn(stall1);
        Mockito.when(dishMapper.selectStallDomain(1L)).thenReturn("CN");
        Mockito.when(dishMapper.selectCount(any())).thenReturn(0L);
        Mockito.when(ingMapper.selectList(any())).thenReturn(List.of(salt, tomato, egg, nitrite));
        Mockito.when(ingMapper.selectBatchIds(any())).thenAnswer(inv -> {
            java.util.Collection<Long> ids = inv.getArgument(0);
            List<FoodIngredient> pool = List.of(salt, tomato, egg, nitrite);
            return pool.stream().filter(i -> ids.contains(i.getId())).toList();
        });
        Mockito.when(dishMapper.insert(any(FoodDish.class))).thenAnswer(inv -> {
            FoodDish d = inv.getArgument(0);
            d.setId(950L);
            return 1;
        });

        DishQualityValidator validator = new DishQualityValidator(stallMapper, dishMapper, ingMapper, null);
        FoodDishServiceImpl dishService = new FoodDishServiceImpl(relService, dishMapper, ingService, redisUtil, null, validator);
        ReflectionTestUtils.setField(dishService, "baseMapper", dishMapper);
        DishImportService importService = new DishImportService(stallMapper, ingMapper, validator, dishService, null);

        // 1. OCR 配料智能对齐（俗称西红柿 -> 番茄、E250 -> 亚硝酸钠、未知词入 unmatched、能量 kJ 转 kcal）
        OcrIngredientMatchDTO ocrDto = new OcrIngredientMatchDTO();
        ocrDto.setIngredientNames(List.of("西红柿(30%)", "鸡蛋", "E250", "未知外星粉末"));
        ocrDto.setExtractedText("黑椒烤肠风味即食\n冷藏保存2-6℃");
        ocrDto.setExtractedNutrition(Map.of("energy_kj", 836.8, "sodium_mg", 620));
        Map<String, Object> ocrMatched = importService.matchIngredientsFromOcr(ocrDto);
        assertEquals(3, ocrMatched.get("matchedCount"));
        assertEquals(1, ocrMatched.get("unmatchedCount"));
        assertEquals("低温冷藏2-6℃", ocrMatched.get("suggestedStorageTemp"));
        @SuppressWarnings("unchecked")
        Map<String, Object> normNut = (Map<String, Object>) ocrMatched.get("extractedNutrition");
        assertEquals(200.0, ((Number) normNut.get("energyKcal")).doubleValue());

        // 2. CSV 批量导菜预检（1 行合法含同义词+空营养自动估算、1 行乱码凑数拦截、1 行文件内重名拦截）
        UserContext.setCurrentUserId(4L);
        UserContext.setCurrentUserRole("STALL_STAFF");
        UserContext.setCurrentStallId(1L);

        String csvContent = "\uFEFF"
                + "菜品名称,所属档口名或ID,菜品分类,烹饪工艺,保存温控,存放时限(小时),售价,配方原料,热量kcal,蛋白质g,脂肪g,钠mg,糖g\r\n"
                + "西红柿炒蛋,川湘家常热炒档,热炒,爆炒,保温>60℃,4,12.00,西红柿;鸡蛋;食用盐,,,,,\r\n"
                + "asdfgh,川湘家常热炒档,热炒,随便,xxx,4,9999,食用盐,,,,,\r\n"
                + "西红柿炒蛋,川湘家常热炒档,热炒,爆炒,保温>60℃,4,12.00,番茄;鸡蛋;食用盐,,,,,\r\n";
        MockMultipartFile csvFile = new MockMultipartFile(
                "file", "batch.csv", "text/csv", csvContent.getBytes(StandardCharsets.UTF_8));
        Map<String, Object> preview = importService.previewCsvImport(csvFile);
        assertEquals(3, preview.get("totalRows"));
        assertEquals(1, preview.get("validRows"));
        assertEquals(2, preview.get("invalidRows"));
        assertEquals(2, preview.get("targetStatusOnSave"), "商户批量导菜应流转为待监管审核(status=2)");

        // 3. 提交通过行 -> 自动写入且 status=2
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> previewRows = (List<Map<String, Object>>) preview.get("rows");
        DishCreateDTO validDto = (DishCreateDTO) previewRows.get(0).get("dto");
        assertNotNull(validDto);

        Map<String, Object> committed = importService.commitCsvImport(List.of(validDto));
        assertEquals(1, committed.get("successCount"));
        assertEquals(0, committed.get("failedCount"));
        assertEquals(2, committed.get("targetStatusOnSave"));
    }

    @Test
    @DisplayName("测试32：六大板块联调P0回归校验（策略POST鉴权、OCR五项*100g营养、预包装720h、麸质预警与括号添加剂检索）")
    void testSixModuleIntegrationP0RegressionFixes() throws Exception {
        // 1. JwtInterceptor: GET /api/ai-governance/policy 放行公开只读；POST 必须校验 JWT 并注入 ADMIN 角色
        JwtUtil jwtUtil = new JwtUtil();
        ReflectionTestUtils.setField(jwtUtil, "secret", "FoodSurveillanceTestSecretKeyMustBeAtLeast32CharsLong123456");
        ReflectionTestUtils.setField(jwtUtil, "expiration", 3600000L);
        JwtInterceptor interceptor = new JwtInterceptor(jwtUtil, null);

        org.springframework.mock.web.MockHttpServletRequest getPolicyReq =
                new org.springframework.mock.web.MockHttpServletRequest("GET", "/api/ai-governance/policy");
        org.springframework.mock.web.MockHttpServletResponse getPolicyResp =
                new org.springframework.mock.web.MockHttpServletResponse();
        assertTrue(interceptor.preHandle(getPolicyReq, getPolicyResp, new Object()),
                "GET /ai-governance/policy 应允许公开只读");

        org.springframework.mock.web.MockHttpServletRequest postNoTokenReq =
                new org.springframework.mock.web.MockHttpServletRequest("POST", "/api/ai-governance/policy");
        org.springframework.mock.web.MockHttpServletResponse postNoTokenResp =
                new org.springframework.mock.web.MockHttpServletResponse();
        assertFalse(interceptor.preHandle(postNoTokenReq, postNoTokenResp, new Object()),
                "POST /ai-governance/policy 无 Token 必须拦截");
        assertEquals(401, postNoTokenResp.getStatus());

        String adminToken = jwtUtil.generateToken(1L, "admin", "ADMIN", null);
        org.springframework.mock.web.MockHttpServletRequest postAdminReq =
                new org.springframework.mock.web.MockHttpServletRequest("POST", "/api/ai-governance/policy");
        postAdminReq.addHeader("Authorization", "Bearer " + adminToken);
        org.springframework.mock.web.MockHttpServletResponse postAdminResp =
                new org.springframework.mock.web.MockHttpServletResponse();
        try {
            assertTrue(interceptor.preHandle(postAdminReq, postAdminResp, new Object()),
                    "POST /ai-governance/policy 携带 ADMIN Token 应放行并填充上下文");
            assertEquals("ADMIN", UserContext.getCurrentUserRole());
        } finally {
            interceptor.afterCompletion(postAdminReq, postAdminResp, new Object(), null);
        }

        // 2. OCR *100g 键名五项营养全量对齐 + CN 预包装即食 720h 放行
        CanteenStallMapper stallMapper = Mockito.mock(CanteenStallMapper.class);
        FoodDishMapper dishMapper = Mockito.mock(FoodDishMapper.class);
        FoodIngredientMapper ingMapper = Mockito.mock(FoodIngredientMapper.class);
        FoodHazardControlGuideMapper guideMapper = Mockito.mock(FoodHazardControlGuideMapper.class);
        CanteenStall cnStall = CanteenStall.builder()
                .id(1L).canteenName("第一食堂").stallName("川湘家常热炒档").dataDomain("CN").status(1).build();
        FoodIngredient pork = FoodIngredient.builder().id(10L).name("猪肉").category("肉禽蛋").build();
        FoodIngredient salt = FoodIngredient.builder().id(11L).name("食用盐").category("调味料").build();
        Mockito.when(stallMapper.selectById(1L)).thenReturn(cnStall);
        Mockito.when(stallMapper.selectList(any())).thenReturn(List.of(cnStall));
        Mockito.when(ingMapper.selectList(any())).thenReturn(List.of(pork, salt));
        Mockito.when(ingMapper.selectBatchIds(any())).thenReturn(List.of(pork, salt));
        Mockito.when(dishMapper.selectList(any())).thenReturn(Collections.emptyList());
        Mockito.when(guideMapper.selectList(any())).thenReturn(Collections.emptyList());

        DishQualityValidator validator = new DishQualityValidator(stallMapper, dishMapper, ingMapper, guideMapper);
        DishImportService importService = new DishImportService(stallMapper, ingMapper, validator, null, null);
        OcrIngredientMatchDTO ocrDto = new OcrIngredientMatchDTO();
        ocrDto.setIngredientNames(List.of("猪肉", "食用盐"));
        ocrDto.setExtractedText("风味香辣烤肠\n常温避光保存");
        ocrDto.setExtractedNutrition(Map.of(
                "energyKcal100g", 285.0,
                "proteins100g", 13.4,
                "fat100g", 19.2,
                "sugars100g", 3.6,
                "sodium100g", 0.82
        ));
        Map<String, Object> ocrMatched = importService.matchIngredientsFromOcr(ocrDto);
        @SuppressWarnings("unchecked")
        Map<String, Object> normNut = (Map<String, Object>) ocrMatched.get("extractedNutrition");
        assertEquals(285.0, ((Number) normNut.get("energyKcal")).doubleValue());
        assertEquals(13.4, ((Number) normNut.get("proteinG")).doubleValue());
        assertEquals(19.2, ((Number) normNut.get("fatG")).doubleValue());
        assertEquals(3.6, ((Number) normNut.get("sugarG")).doubleValue());
        assertEquals(820.0, ((Number) normNut.get("sodiumMg")).doubleValue());

        DishCreateDTO packagedDto = new DishCreateDTO();
        packagedDto.setStallId(1L);
        packagedDto.setDishName("风味香辣烤肠");
        packagedDto.setCategory("预制即食");
        packagedDto.setPrice(BigDecimal.valueOf(8.5));
        packagedDto.setCookingMethod("预包装即食");
        packagedDto.setStorageTemp("常温避光");
        packagedDto.setShelfLifeHours(720);
        DishCreateDTO.IngredientItem i1 = new DishCreateDTO.IngredientItem();
        i1.setIngredientId(10L); i1.setProportion("主料"); i1.setIsRaw(0);
        DishCreateDTO.IngredientItem i2 = new DishCreateDTO.IngredientItem();
        i2.setIngredientId(11L); i2.setProportion("辅料"); i2.setIsRaw(0);
        packagedDto.setIngredients(List.of(i1, i2));
        DishValidationResultVO valRes = validator.validateAndEstimate(packagedDto, null);
        assertTrue(valRes.isValid(), "CN 域预包装即食 720h 应通过质检: " + valRes.getHardErrors());

        // 3. 麸质不耐受(乳糜泻) 预设触发 RED_DANGER
        UserMapper userMapper = Mockito.mock(UserMapper.class);
        UserHealthProfileService profileService = Mockito.mock(UserHealthProfileService.class);
        DishIngredientRelationService relService = Mockito.mock(DishIngredientRelationService.class);
        CrossHazardDetectionService crossService = Mockito.mock(CrossHazardDetectionService.class);
        PersonalWarningLogMapper warnLogMapper = Mockito.mock(PersonalWarningLogMapper.class);
        User celiacUser = User.builder().id(9L).username("celiac_u").realName("陈同学").role("STUDENT").build();
        UserHealthProfile celiacProfile = UserHealthProfile.builder()
                .userId(9L).metabolicTraits("麸质不耐受(乳糜泻)").build();
        FoodDish wheatDish = FoodDish.builder().id(88L).stallId(1L).dishName("红烧牛肉拉面").category("面点主食").build();
        FoodIngredient wheat = FoodIngredient.builder().id(801L).name("小麦面粉").category("主食谷物").allergenCode("A01").build();
        DishIngredientRelation rel = DishIngredientRelation.builder().id(1L).dishId(88L).ingredientId(801L).isRaw(0).build();
        Mockito.when(userMapper.selectById(9L)).thenReturn(celiacUser);
        Mockito.when(profileService.getByUserId(9L)).thenReturn(celiacProfile);
        Mockito.when(dishMapper.selectBatchIds(List.of(88L))).thenReturn(List.of(wheatDish));
        Mockito.when(relService.getByDishId(88L)).thenReturn(List.of(rel));
        Mockito.when(ingMapper.selectBatchIds(any())).thenReturn(List.of(wheat));
        Mockito.when(crossService.detectMultiDishCrossHazards(any())).thenReturn(Collections.emptyList());

        DrugFoodConflictMapper drugMapper = Mockito.mock(DrugFoodConflictMapper.class);
        Mockito.when(drugMapper.selectList(any())).thenReturn(Collections.emptyList());
        MlInferenceEngine offlineMl = new MlInferenceEngine(new DlServiceClient(false, "http://localhost:8000", 300));
        offlineMl.init();
        PersonalWarningServiceImpl warningService = new PersonalWarningServiceImpl(
                userMapper, profileService, dishMapper, ingMapper, relService, crossService, offlineMl, drugMapper);
        ReflectionTestUtils.setField(warningService, "baseMapper", warnLogMapper);
        PersonalCheckDTO checkDto = new PersonalCheckDTO();
        checkDto.setUserId(9L);
        checkDto.setDishIds(List.of(88L));
        PersonalWarningResultVO warnRes = warningService.evaluatePersonalWarning(checkDto);
        assertEquals("RED_DANGER", warnRes.getWarningLevel());
        assertTrue(warnRes.getMatchedChronicRisks().stream().anyMatch(s -> s.contains("麸质")));

        // 4. SmartSearchMatcher 括号添加剂名 "硝酸钠(E251)" 精准命中 "硝酸钠"
        com.campus.foodsurveillance.search.SmartSearchMatcher matcher =
                new com.campus.foodsurveillance.search.SmartSearchMatcher();
        com.campus.foodsurveillance.search.SmartSearchMatcher.IndexedDoc doc =
                com.campus.foodsurveillance.search.SmartSearchMatcher.IndexedDoc.of(
                        1L, "ADDITIVE", "硝酸钠", "E251 护色剂", "护色剂", "E251", "");
        assertFalse(matcher.search("硝酸钠(E251)", List.of(doc), null).isEmpty(), "带括号添加剂名应命中标准库词条");
    }
}
