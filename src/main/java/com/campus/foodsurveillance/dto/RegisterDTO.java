package com.campus.foodsurveillance.dto;

import lombok.Data;

@Data
public class RegisterDTO {
    private String username;
    private String password;
    private String realName;
    private String role; // STUDENT, TEACHER, STALL_STAFF, ADMIN
    private String email;
    private String phone;
    private String department;
}
