package com.campus.foodsurveillance.config;

import com.campus.foodsurveillance.model.CanteenStall;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.serializer.SerializationException;

import java.nio.charset.StandardCharsets;
import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class CacheCompatibilityTest {
    private final org.springframework.data.redis.serializer.GenericJacksonJsonRedisSerializer cache =
            RedisConfig.cacheSerializer();

    @Test void readsPreviousJackson2EnvelopeAndPreservesTimeAndDecimal() throws Exception {
        // Use the previous writer so BigDecimal and collection type ids match actual cached values.
        var legacy = new com.fasterxml.jackson.databind.ObjectMapper()
                .registerModule(new com.fasterxml.jackson.datatype.jsr310.JavaTimeModule())
                .setDateFormat(new java.text.SimpleDateFormat("yyyy-MM-dd HH:mm:ss"))
                .activateDefaultTyping(com.fasterxml.jackson.databind.jsontype.BasicPolymorphicTypeValidator.builder()
                                .allowIfSubType("com.campus.foodsurveillance.model.").build(),
                        com.fasterxml.jackson.databind.ObjectMapper.DefaultTyping.NON_FINAL,
                        com.fasterxml.jackson.annotation.JsonTypeInfo.As.PROPERTY);
        var source = new CanteenStall();
        source.setId(17L);
        source.setStallName("测试档口");
        source.setHygieneScore(new BigDecimal("96.50"));
        source.setCreateTime(LocalDateTime.of(2026, 1, 2, 3, 4, 5));
        byte[] data = legacy.writeValueAsBytes(new ArrayList<>(List.of(source)));
        var old = assertInstanceOf(List.class, cache.deserialize(data));
        var stall = assertInstanceOf(CanteenStall.class, old.get(0));
        assertEquals(17L, stall.getId());
        assertEquals("测试档口", stall.getStallName());
        assertEquals(LocalDateTime.of(2026, 1, 2, 3, 4, 5), stall.getCreateTime());
        assertEquals("96.50", stall.getHygieneScore().toPlainString());
        assertEquals(old, cache.deserialize(cache.serialize(old)));
    }

    @Test void supportsLoginCountersAndRejectsNonCacheTypes() {
        assertEquals(2, cache.deserialize("2".getBytes(StandardCharsets.UTF_8)));
        assertEquals("1", cache.deserialize(cache.serialize("1")));
        assertThrows(SerializationException.class, () -> cache.deserialize("""
                {"@class":"java.io.File","path":"sample"}
                """.getBytes(StandardCharsets.UTF_8)));
    }
}
