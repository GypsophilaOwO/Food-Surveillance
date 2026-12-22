package com.campus.foodsurveillance.service;

import tools.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;

import java.util.List;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class DevicePasskeysTest {
    private final String origin = "https://web.gypsophilaowo.cn";
    private final StringRedisTemplate redis = mock(StringRedisTemplate.class);
    private final ObjectMapper json = new ObjectMapper();
    private final DevicePasskeys web = new DevicePasskeys(origin,redis,json);

    @Test void allowOnlyVerifiedSingleDeviceCredentials() {
        for (int flags=0;flags<8;flags++) {
            final int value = flags;
            Runnable check = () -> DevicePasskeys.checkDevice((value&1)!=0,(value&2)!=0,(value&4)!=0);
            if (value==1) assertDoesNotThrow(check::run);
            else assertThrows(DevicePasskeys.Denied.class,check::run);
        }
    }

    @Test void exactOrigin() {
        web.checkOrigin(origin);
        for (String other : List.of("https://gypsophilaowo.cn","http://web.gypsophilaowo.cn",origin+":9000","null")) {
            assertThrows(DevicePasskeys.Denied.class,()->web.checkOrigin(other));
            assertThrows(IllegalStateException.class,()->new DevicePasskeys(other,redis,json));
        }
    }

    @Test @SuppressWarnings("unchecked") void requiredUserVerificationAndFreshChallenges() throws Exception {
        ValueOperations<String,String> ops = mock(ValueOperations.class);
        when(redis.opsForValue()).thenReturn(ops);
        var create = web.registration(new byte[32],List.of(),0).publicKey();
        var login = web.assertion(new byte[32],DevicePasskeys.LOGIN,"",0,null).publicKey();
        assertEquals("web.gypsophilaowo.cn",create.at("/rp/id").stringValue());
        assertEquals("required",create.at("/authenticatorSelection/userVerification").stringValue());
        assertEquals("required",create.at("/authenticatorSelection/residentKey").stringValue());
        assertEquals("required",login.path("userVerification").stringValue());
        assertNotEquals(create.get("challenge"),login.get("challenge"));
        assertFalse(login.hasNonNull("allowCredentials"));
    }
}
