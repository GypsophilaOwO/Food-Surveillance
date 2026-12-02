package com.campus.foodsurveillance.exception;

/**
 * 权限不足或跨档口/跨用户越权访问异常（由 GlobalExceptionHandler 统一映射为 HTTP 403）
 */
public class AccessDeniedException extends RuntimeException {
    public AccessDeniedException(String message) {
        super(message);
    }
}
