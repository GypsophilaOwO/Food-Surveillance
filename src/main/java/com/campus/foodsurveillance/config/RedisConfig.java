package com.campus.foodsurveillance.config;

import com.fasterxml.jackson.annotation.JsonTypeInfo;
import tools.jackson.databind.DefaultTyping;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.jsontype.BasicPolymorphicTypeValidator;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.data.redis.connection.RedisConnectionFactory;
import org.springframework.data.redis.core.RedisTemplate;
import org.springframework.data.redis.serializer.GenericJacksonJsonRedisSerializer;
import org.springframework.data.redis.serializer.StringRedisSerializer;

import java.text.SimpleDateFormat;

@Configuration
public class RedisConfig {

    @Bean
    public RedisTemplate<String, Object> redisTemplate(RedisConnectionFactory connectionFactory) {
        RedisTemplate<String, Object> template = new RedisTemplate<>();
        template.setConnectionFactory(connectionFactory);

        StringRedisSerializer keySerializer = new StringRedisSerializer();
        template.setKeySerializer(keySerializer);
        template.setHashKeySerializer(keySerializer);

        var valueSerializer = cacheSerializer();
        template.setValueSerializer(valueSerializer);
        template.setHashValueSerializer(valueSerializer);
        template.afterPropertiesSet();
        return template;
    }

    static GenericJacksonJsonRedisSerializer cacheSerializer() {
        // Keep the existing @class envelope and Java time format for warm caches.
        var types = BasicPolymorphicTypeValidator.builder()
                .allowIfSubType("com.campus.foodsurveillance.model.")
                .allowIfSubType("com.campus.foodsurveillance.vo.")
                .allowIfSubType(java.util.Collection.class)
                .allowIfSubType(java.util.Map.class)
                .allowIfSubType(Number.class)
                .allowIfSubType("java.time.")
                .build();
        var mapper = JsonMapper.builder()
                .defaultDateFormat(new SimpleDateFormat("yyyy-MM-dd HH:mm:ss"))
                .activateDefaultTyping(types, DefaultTyping.NON_FINAL, JsonTypeInfo.As.PROPERTY)
                .build();
        return new GenericJacksonJsonRedisSerializer(mapper);
    }
}
