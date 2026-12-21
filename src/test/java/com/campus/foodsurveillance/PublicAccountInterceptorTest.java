package com.campus.foodsurveillance;

import com.campus.foodsurveillance.service.SiteAccounts;

import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.controller.MerchantAccessController;
import com.campus.foodsurveillance.interceptor.PublicAccountInterceptor;
import com.campus.foodsurveillance.mapper.UserMapper;
import com.campus.foodsurveillance.interceptor.JwtInterceptor;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class PublicAccountInterceptorTest {
    private final UserMapper users = mock(UserMapper.class);
    private final PublicAccountInterceptor gate = new PublicAccountInterceptor(users);

    @AfterEach
    void clear() { UserContext.clear(); }

    private boolean check(String method, String path) throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest(method, "/api" + path);
        request.setContextPath("/api");
        request.setAttribute(JwtInterceptor.ACCESS_VERSION, 0L);
        var response = new MockHttpServletResponse();
        boolean allowed = gate.preHandle(request, response, new Object());
        assertEquals(allowed ? 200 : 401, response.getStatus());
        return allowed;
    }

    @Test
    void anonymousAndStaleGrantsAreRejected() throws Exception {
        assertFalse(check("GET", "/auth/info"));
        UserContext.setCurrentUserId(7L);
        UserContext.setCurrentUserRole("STALL_STAFF");
        UserContext.setCurrentStallId(1L);
        when(users.siteAccess(7L)).thenReturn(new UserMapper.SiteAccess("STALL_STAFF", 2L, false, 0, true));
        assertFalse(check("POST", "/trace/FIELD/lots"));
        assertNull(UserContext.getCurrentUserId());
    }

    @Test
    void disabledOrRestoredAccountsCannotReuseOldCredentials() throws Exception {
        for (var row : java.util.List.of(new UserMapper.SiteAccess("STUDENT", null, true, 0, true),
                new UserMapper.SiteAccess("STUDENT", null, false, 2, true))) {
            UserContext.setCurrentUserId(7L);
            UserContext.setCurrentUserRole("STUDENT");
            when(users.siteAccess(7L)).thenReturn(row);
            assertFalse(check("GET", "/auth/info"));
            assertNull(UserContext.getCurrentUserId());
        }
        verify(users, never()).touchActivity(anyLong(), anyLong());
    }

    @Test
    void activityIsThrottledAndLogoutDoesNotRefreshActivity() throws Exception {
        UserContext.setCurrentUserId(7L);
        UserContext.setCurrentUserRole("STUDENT");
        when(users.siteAccess(7L)).thenReturn(new UserMapper.SiteAccess("STUDENT", null, false, 0, false),
                new UserMapper.SiteAccess("STUDENT", null, false, 0, true));
        assertTrue(check("GET", "/auth/info"));
        assertTrue(check("POST", "/auth/logout"));
        verify(users, never()).touchActivity(anyLong(), anyLong());
        assertTrue(check("GET", "/auth/info"));
        verify(users).touchActivity(7L, 0L);
    }

    @Test
    void onlyConsumerDemoQueriesGetReadOnlyAccess() throws Exception {
        when(users.siteAccess(7L)).thenReturn(new UserMapper.SiteAccess("STUDENT", null, false, 0, true));
        UserContext.setCurrentUserId(7L);
        UserContext.setCurrentUserRole("STUDENT");
        assertTrue(check("GET", "/trace/FIELD/stats"));
        assertFalse(UserContext.isDemoReader());
        assertTrue(check("POST", "/incidents/DEMO"));
        assertFalse(UserContext.isDemoReader());
        assertTrue(check("GET", "/trace/DEMO/lots/1"));
        assertTrue(UserContext.isDemoReader());
        assertFalse(UserContext.canManageStall(1L));
        assertFalse(UserContext.isAdmin());
    }

    @Test
    void merchantCannotAssignRolesOrGainOtherStores() throws Exception {
        UserContext.setCurrentUserId(7L);
        UserContext.setCurrentUserRole("STALL_STAFF");
        UserContext.setCurrentStallId(1L);
        when(users.siteAccess(7L)).thenReturn(new UserMapper.SiteAccess("STALL_STAFF", 1L, false, 0, false));
        assertTrue(check("GET", "/incidents/DEMO"));
        assertFalse(UserContext.isDemoReader());
        assertFalse(UserContext.canManageStall(2L));
        var db = mock(JdbcTemplate.class);
        var access = new MerchantAccessController(db, org.mockito.Mockito.mock(SiteAccounts.class));
        assertEquals(403, access.lookup(new MerchantAccessController.Lookup("member")).getCode());
        assertEquals(403, access.assign(new MerchantAccessController.Assignment(8, "member", null, 1L, 0L)).getCode());
        verifyNoInteractions(db);
    }
}
