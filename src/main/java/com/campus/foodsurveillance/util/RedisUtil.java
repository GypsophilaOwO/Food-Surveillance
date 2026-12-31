package com.campus.foodsurveillance.util;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.data.redis.core.RedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.data.redis.serializer.StringRedisSerializer;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.util.concurrent.TimeUnit;
import java.util.List;

/**
 * Redis 缓存与轻量级计数器工具（内置异常捕获与自动降级，避免缓存单点故障拖垮核心业务）
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class RedisUtil {

    private final RedisTemplate<String, Object> redisTemplate;

    // Public authentication must distinguish a missing key from a failed Redis command.
    public boolean isRevoked(String key) {
        Boolean revoked = redisTemplate.hasKey(key);
        if (revoked == null) throw new DataAccessResourceFailureException("无法核实会话");
        return revoked;
    }

    public void revoke(String key, long ttl) {
        redisTemplate.opsForValue().set(key, "1", Duration.ofSeconds(ttl));
    }

    public void clearFailures(String key) {
        if (redisTemplate.delete(key) == null) throw new DataAccessResourceFailureException("未能清除失败计数");
    }

    public Object loginFailures(String key) {
        return redisTemplate.opsForValue().get(key);
    }

    // An interruption between INCR and EXPIRE must not leave an account locked indefinitely.
    private static final DefaultRedisScript<Long> LOGIN_FAILURE = new DefaultRedisScript<>("""
            local count = redis.call('INCR', KEYS[1])
            if count == 1 or redis.call('TTL', KEYS[1]) < 0 then
              redis.call('EXPIRE', KEYS[1], ARGV[1])
            end
            return count
            """, Long.class);

    public Long recordLoginFailure(String key, long ttl) {
        return redisTemplate.execute(LOGIN_FAILURE, StringRedisSerializer.UTF_8, null,
                List.of(key), Long.toString(ttl));
    }

    public void set(String key, Object value) {
        try {
            redisTemplate.opsForValue().set(key, value);
        } catch (Exception e) {
            log.warn("Redis set 降级跳过: key={}, reason={}", key, e.getMessage());
        }
    }

    public void set(String key, Object value, long timeoutSeconds) {
        try {
            redisTemplate.opsForValue().set(key, value, Duration.ofSeconds(timeoutSeconds));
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
            return redisTemplate.expire(key, Duration.ofSeconds(timeoutSeconds));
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
                redisTemplate.expire(key, Duration.ofSeconds(timeoutSeconds));
            }
            return count;
        } catch (Exception e) {
            log.warn("Redis incrementWithTtl 降级跳过: key={}, reason={}", key, e.getMessage());
            return null;
        }
    }
}
