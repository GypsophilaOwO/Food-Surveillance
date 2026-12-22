package com.campus.foodsurveillance;

import com.campus.foodsurveillance.service.SiteAccounts;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.campus.foodsurveillance.aspect.RolePermissionAspect;
import com.campus.foodsurveillance.config.WebMvcConfig;
import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.controller.AuthController;
import com.campus.foodsurveillance.controller.JobPositionController;
import com.campus.foodsurveillance.dto.LoginDTO;
import com.campus.foodsurveillance.exception.GlobalExceptionHandler;
import com.campus.foodsurveillance.interceptor.JwtInterceptor;
import com.campus.foodsurveillance.interceptor.LoggingInterceptor;
import com.campus.foodsurveillance.model.User;
import com.campus.foodsurveillance.service.JobPositionService;
import com.campus.foodsurveillance.service.UserService;
import com.campus.foodsurveillance.service.impl.UserServiceImpl;
import com.campus.foodsurveillance.util.JwtUtil;
import com.campus.foodsurveillance.util.RedisUtil;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.slf4j.LoggerFactory;
import org.springframework.aop.aspectj.annotation.AspectJProxyFactory;
import org.springframework.http.MediaType;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.servlet.config.annotation.InterceptorRegistration;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;

import javax.xml.parsers.DocumentBuilderFactory;
import java.io.InputStream;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 日志系统核心组件单元测试
 * 验证：请求日志拦截器、拦截器注册顺序、全局异常日志级别、AOP权限拦截ERROR日志及logback-spring.xml配置
 */
class LoggingSystemTest {

    @AfterEach
    void cleanupContext() {
        UserContext.clear();
    }

    private ListAppender<ILoggingEvent> attachAppender(Class<?> targetClass) {
        Logger logger = (Logger) LoggerFactory.getLogger(targetClass);
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        logger.addAppender(appender);
        return appender;
    }

    @Test
    @DisplayName("测试1：验证 logback-spring.xml 结构与分级 Appender 配置正确")
    void testLogbackSpringXmlConfiguration() throws Exception {
        try (InputStream is = getClass().getClassLoader().getResourceAsStream("logback-spring.xml")) {
            assertNotNull(is, "src/main/resources/logback-spring.xml 必须存在");
            var doc = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(is);
            var appenders = doc.getElementsByTagName("appender");
            assertEquals(7, appenders.getLength(), "应包含 CONSOLE, INFO_FILE, ERROR_FILE, DEBUG_FILE, WARN_FILE, TRACE_FILE, ALL_FILE 共 7 个 Appender");

            var loggers = doc.getElementsByTagName("logger");
            boolean hasProjectLogger = false;
            for (int i = 0; i < loggers.getLength(); i++) {
                var attrs = loggers.item(i).getAttributes();
                if ("com.campus.foodsurveillance".equals(attrs.getNamedItem("name").getNodeValue())) {
                    assertEquals("DEBUG", attrs.getNamedItem("level").getNodeValue());
                    hasProjectLogger = true;
                }
            }
            assertTrue(hasProjectLogger, "应配置项目包 com.campus.foodsurveillance 日志级别为 DEBUG");
        }
    }

    @Test
    @DisplayName("测试2：请求日志拦截器应优先于 JWT 拦截器执行，并记录被 JWT 拦截的请求")
    void testLoggingInterceptorRunsBeforeJwtAndLogsRejectedRequests() throws Exception {
        ListAppender<ILoggingEvent> logAppender = attachAppender(LoggingInterceptor.class);
        ListAppender<ILoggingEvent> jwtAppender = attachAppender(JwtInterceptor.class);

        JwtUtil jwtUtil = new JwtUtil();
        ReflectionTestUtils.setField(jwtUtil, "secret", "food-surveillance-system-jwt-secret-key-2026-safe-security-token-architecture");
        ReflectionTestUtils.setField(jwtUtil, "expiration", 604800000L);

        LoggingInterceptor loggingInterceptor = new LoggingInterceptor();
        JwtInterceptor jwtInterceptor = new JwtInterceptor(jwtUtil);

        // 验证 WebMvcConfig 中的注册顺序与优先级
        WebMvcConfig webMvcConfig = new WebMvcConfig(jwtInterceptor, loggingInterceptor, org.mockito.Mockito.mock(com.campus.foodsurveillance.mapper.UserMapper.class));
        InterceptorRegistry registry = new InterceptorRegistry();
        webMvcConfig.addInterceptors(registry);
        @SuppressWarnings("unchecked")
        List<InterceptorRegistration> registrations = (List<InterceptorRegistration>) ReflectionTestUtils.getField(registry, "registrations");
        assertNotNull(registrations);
        assertEquals(2, registrations.size());
        assertSame(loggingInterceptor, ReflectionTestUtils.getField(registrations.get(0), "interceptor"));
        assertSame(jwtInterceptor, ReflectionTestUtils.getField(registrations.get(1), "interceptor"));
        assertEquals(0, ReflectionTestUtils.getField(registrations.get(0), "order"));
        assertEquals(1, ReflectionTestUtils.getField(registrations.get(1), "order"));

        JobPositionService jobPositionService = Mockito.mock(JobPositionService.class);
        MockMvc mockMvc = MockMvcBuilders.standaloneSetup(new JobPositionController(jobPositionService))
                .addInterceptors(loggingInterceptor, jwtInterceptor)
                .build();

        mockMvc.perform(delete("/job-position/1")
                        .header("X-Forwarded-For", "10.0.0.12"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value(401));

        List<ILoggingEvent> events = logAppender.list;
        assertTrue(events.stream().anyMatch(e ->
                e.getLevel() == Level.INFO && e.getFormattedMessage().contains("====> 请求开始: DELETE /job-position/1 | IP: 10.0.0.12")));
        assertTrue(events.stream().anyMatch(e ->
                e.getLevel() == Level.INFO && e.getFormattedMessage().contains("<==== 请求结束: DELETE /job-position/1 | 状态: 401")));
        assertTrue(jwtAppender.list.stream().anyMatch(e ->
                e.getLevel() == Level.WARN && e.getFormattedMessage().contains("JWT认证失败")));
    }

    @Test
    void registrationDistinguishesConflictsFromUnavailableStorage() throws Exception {
        var service = Mockito.mock(UserService.class);
        Mockito.when(service.register(Mockito.any()))
                .thenThrow(new org.springframework.dao.DuplicateKeyException("private detail"))
                .thenThrow(new org.springframework.dao.DataAccessResourceFailureException("private detail"));
        MockMvc mvc = MockMvcBuilders.standaloneSetup(new AuthController(service))
                .setControllerAdvice(new GlobalExceptionHandler()).build();
        for (int code : List.of(400, 503)) {
            var response = mvc.perform(post("/auth/register").contentType(MediaType.APPLICATION_JSON)
                            .content("{\"username\":\"registration-test\",\"password\":\"test-only-input\"}"))
                    .andExpect(status().is(code))
                    .andExpect(jsonPath("$.code").value(code))
                    .andExpect(jsonPath("$.data").doesNotExist()).andReturn().getResponse();
            assertFalse(response.getContentAsString().contains("private detail"));
        }
    }

    @Test
    void publicRegistrationRejectsShortOrOversizePasswordsAndIncompletePhonesBeforeStorage() throws Exception {
        var service = new UserServiceImpl(new BCryptPasswordEncoder(), Mockito.mock(JwtUtil.class),
                Mockito.mock(RedisUtil.class), Mockito.mock(SiteAccounts.class));
        org.springframework.test.util.ReflectionTestUtils.setField(service, "publicSite", true);
        MockMvc mvc = MockMvcBuilders.standaloneSetup(new AuthController(service))
                .setControllerAdvice(new GlobalExceptionHandler()).build();
        for (String fields : List.of("\"password\":\"mock-nine\"", "\"password\":\"" + "测".repeat(25) + "\"",
                "\"password\":\"test-only-input\",\"phone\":\"1390000000\"")) {
            mvc.perform(post("/auth/register").contentType(MediaType.APPLICATION_JSON)
                            .content("{\"username\":\"registration-test\"," + fields + "}"))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value(400))
                    .andExpect(jsonPath("$.data").doesNotExist());
        }
    }

    @Test
    @DisplayName("测试3：参数校验失败记录 WARN 日志，运行时异常记录 ERROR 日志")
    void testGlobalExceptionHandlerLogsWarnAndError() throws Exception {
        ListAppender<ILoggingEvent> appender = attachAppender(GlobalExceptionHandler.class);

        UserService userService = Mockito.mock(UserService.class);
        MockMvc mockMvc = MockMvcBuilders.standaloneSetup(new AuthController(userService))
                .setControllerAdvice(new GlobalExceptionHandler())
                .addInterceptors(new LoggingInterceptor())
                .build();

        mockMvc.perform(post("/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"ab\",\"password\":\"123\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value(400));

        assertTrue(appender.list.stream().anyMatch(e ->
                e.getLevel() == Level.WARN && e.getFormattedMessage().contains("参数校验失败:")));

        GlobalExceptionHandler handler = new GlobalExceptionHandler();
        handler.handleRuntimeException(new RuntimeException("模拟运行时故障"));
        assertTrue(appender.list.stream().anyMatch(e ->
                e.getLevel() == Level.ERROR && e.getFormattedMessage().contains("运行时异常: 模拟运行时故障")));
    }

    @Test
    @DisplayName("测试4：无权限角色调用受保护删除接口时，AOP 切面记录 ERROR 日志")
    void testRolePermissionAspectLogsErrorWhenForbidden() {
        ListAppender<ILoggingEvent> appender = attachAppender(RolePermissionAspect.class);

        JobPositionService jobPositionService = Mockito.mock(JobPositionService.class);
        JobPositionController target = new JobPositionController(jobPositionService);
        AspectJProxyFactory factory = new AspectJProxyFactory(target);
        factory.addAspect(new RolePermissionAspect());
        JobPositionController proxy = factory.getProxy();

        UserContext.setCurrentUserId(2L);
        UserContext.setCurrentUserRole("STUDENT");

        var result = proxy.delete(1L);
        assertEquals(403, result.getCode());
        assertTrue(appender.list.stream().anyMatch(e ->
                e.getLevel() == Level.ERROR && e.getFormattedMessage().contains("权限校验失败")));
    }

    @Test
    @DisplayName("测试5：UserServiceImpl 记录 DEBUG 缓存日志与 WARN/INFO 业务日志")
    void testUserServiceLogsBusinessAndCacheEvents() {
        Logger logger = (Logger) LoggerFactory.getLogger(UserServiceImpl.class);
        Level originalLevel = logger.getLevel();
        logger.setLevel(Level.DEBUG);
        ListAppender<ILoggingEvent> appender = attachAppender(UserServiceImpl.class);

        try {
            JwtUtil jwtUtil = new JwtUtil();
            ReflectionTestUtils.setField(jwtUtil, "secret", "food-surveillance-system-jwt-secret-key-2026-safe-security-token-architecture");
            ReflectionTestUtils.setField(jwtUtil, "expiration", 604800000L);
            RedisUtil redisUtil = Mockito.mock(RedisUtil.class);

            User cachedUser = User.builder().id(2L).username("student_zhang").role("STUDENT").build();
            Mockito.when(redisUtil.get("user:info:2")).thenReturn(cachedUser);

            UserServiceImpl service = new UserServiceImpl(new BCryptPasswordEncoder(), jwtUtil, redisUtil, org.mockito.Mockito.mock(SiteAccounts.class));
            User fetched = service.getUserInfo(2L);
            assertNotNull(fetched);

            assertThrows(RuntimeException.class, () -> service.login(new LoginDTO()));

            assertTrue(appender.list.stream().anyMatch(e ->
                    e.getLevel() == Level.DEBUG && e.getFormattedMessage().contains("从缓存获取用户信息: key=user:info:2")));
            assertTrue(appender.list.stream().anyMatch(e ->
                    e.getLevel() == Level.INFO && e.getFormattedMessage().contains("用户登录请求")));
            assertTrue(appender.list.stream().anyMatch(e ->
                    e.getLevel() == Level.WARN && e.getFormattedMessage().contains("登录失败: 用户名或密码为空")));
        } finally {
            logger.setLevel(originalLevel);
        }
    }
}
