package com.campus.foodsurveillance.util;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.data.redis.core.RedisTemplate;
import org.springframework.stereotype.Component;

import java.util.concurrent.TimeUnit;

/**
 * Redis 缓存与轻量级计数器工具（内置异常捕获与自动降级，避免缓存单点故障拖垮核心业务）
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class RedisUtil {

    private final RedisTemplate<String, Object> redisTemplate;

    public void set(String key, Object value) {
        try {
            redisTemplate.opsForValue().set(key, value);
        } catch (Exception e) {
            log.warn("Redis set 降级跳过: key={}, reason={}", key, e.getMessage());
        }
    }

    public void set(String key, Object value, long timeoutSeconds) {
        try {
            redisTemplate.opsForValue().set(key, value, timeoutSeconds, TimeUnit.SECONDS);
        } catch (Exception e) {
            log.warn("Redis set(ttl) 降级跳过: key={}, reason={}", key, e.getMessage());
        }
    }

    public Object get(String key) {
        try {
            return redisTemplate.opsForValue().get(key);
        } catch (Exception e) {
            log.warn("Redis get 降级回源数据库: key={}, reason={}", key, e.getMessage());
            return null;
        }
    }

    public Boolean delete(String key) {
        try {
            return redisTemplate.delete(key);
        } catch (Exception e) {
            log.warn("Redis delete 降级跳过: key={}, reason={}", key, e.getMessage());
            return false;
        }
    }

    public Boolean hasKey(String key) {
        try {
            return redisTemplate.hasKey(key);
        } catch (Exception e) {
            log.warn("Redis hasKey 降级返回 false: key={}, reason={}", key, e.getMessage());
            return false;
        }
    }

    public Boolean expire(String key, long timeoutSeconds) {
        try {
            return redisTemplate.expire(key, timeoutSeconds, TimeUnit.SECONDS);
        } catch (Exception e) {
            log.warn("Redis expire 降级跳过: key={}, reason={}", key, e.getMessage());
            return false;
        }
    }

    public Long getExpire(String key) {
        try {
            return redisTemplate.getExpire(key, TimeUnit.SECONDS);
        } catch (Exception e) {
            log.warn("Redis getExpire 降级返回 -1: key={}, reason={}", key, e.getMessage());
            return -1L;
        }
    }

    /**
     * 原子自增并仅在首次写入时绑定过期时间（用于登录防暴破计数）
     */
    public Long incrementWithTtl(String key, long timeoutSeconds) {
        try {
            Long count = redisTemplate.opsForValue().increment(key);
            if (count != null && count == 1L && timeoutSeconds > 0) {
                redisTemplate.expire(key, timeoutSeconds, TimeUnit.SECONDS);
            }
            return count;
        } catch (Exception e) {
            log.warn("Redis incrementWithTtl 降级跳过: key={}, reason={}", key, e.getMessage());
            return null;
        }
    }
}
