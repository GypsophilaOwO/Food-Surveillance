package com.campus.foodsurveillance.common;

import io.swagger.v3.oas.annotations.media.Schema;
import lombok.Data;

/**
 * 统一接口响应结果类
 *
 * @param <T> 数据泛型
 */
@Data
@Schema(description = "统一响应结果封装")
public class Result<T> {

    @Schema(description = "响应业务状态码 (200:成功, 400:参数错误, 401:未认证, 403:权限不足, 500:系统异常)", example = "200")
    private Integer code;

    @Schema(description = "响应提示消息", example = "操作成功")
    private String message;

    @Schema(description = "核心业务数据载荷")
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
