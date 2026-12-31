package com.campus.foodsurveillance.vo;

import com.fasterxml.jackson.annotation.JsonInclude;

/** Registration-only response. The code must never become part of User or LoginVO. */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record RegisterVO(long id, String username, String role, String recoveryCode) {
    @Override public String toString() { return "RegisterVO[redacted]"; }
}
