package com.campus.foodsurveillance.vo;

/** 账号选择器只读取目录字段，个人档案按选中账号单独授权加载。 */
public record HealthProfileSummaryVO(Long id, String username, String realName, String role,
                                     boolean hasProfile, long memberCount) {}
