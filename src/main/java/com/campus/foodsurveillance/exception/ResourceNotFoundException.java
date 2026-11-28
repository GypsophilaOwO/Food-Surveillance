package com.campus.foodsurveillance.exception;

/** Signals that a requested domain entity does not exist (mapped to HTTP 404). */
public class ResourceNotFoundException extends RuntimeException {

    public ResourceNotFoundException(String message) {
        super(message);
    }
}
