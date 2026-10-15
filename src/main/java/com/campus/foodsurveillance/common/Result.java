package com.campus.foodsurveillance.common;

import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * 统一接口响应结果类
 *
 * @param <T> 数据泛型
 */
@Data
public class Result<T> {

    /**
     * 响应状态码
     * 200: 成功
     * 400: 参数错误
     * 401: 未认证
     * 403: 权限不足
     * 500: 系统异常
     */
    private Integer code;

    /**
     * 提示消息
     */
    private String message;

    /**
     * 核心数据载荷
     */
    private T data;

    public Result() {
    }

    public Result(Integer code, String message, T data) {
        this.code = code;
        this.message = message;
        this.data = data;
    }

    public static <T> Result<T> success() {
        return new Result<>(200, "操作成功", null);
    }

    public static <T> Result<T> success(T data) {
        return new Result<>(200, "操作成功", data);
    }

    public static <T> Result<T> success(String message, T data) {
        return new Result<>(200, message, data);
    }

    public static <T> Result<T> error(String message) {
        return new Result<>(500, message, null);
    }

    public static <T> Result<T> error(Integer code, String message) {
        return new Result<>(code, message, null);
    }
}
