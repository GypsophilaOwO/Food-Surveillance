package com.campus.foodsurveillance.exception;

/** The operator must fetch the new decision or use a new operation ID. */
public class ReviewConflictException extends RuntimeException {
    public ReviewConflictException(String message) {
        super(message);
    }
}
