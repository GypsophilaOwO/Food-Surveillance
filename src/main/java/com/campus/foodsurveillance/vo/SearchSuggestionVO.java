package com.campus.foodsurveillance.vo;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * 通用智能搜索联想建议项（支持俗称/方言/跳字/拼音命中标注）
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class SearchSuggestionVO {
    private Long id;
    /** 实体类型: DISH / INGREDIENT / STALL / ADDITIVE / DRUG / GUIDE / RULE */
    private String entityType;
    /** 正式主名称 */
    private String label;
    /** 补充说明（所属档口 / 分类 / 药品或标准出处） */
    private String subLabel;
    /** 命中方式标签（精准匹配 / 俗称/方言 / 跳字模糊 / 拼音匹配 / E编码） */
    private String matchTag;
    /** 点击后回填到搜索框的值 */
    private String fillValue;
    /** 附加徽章（如 E250 / 致敏原 / CN/US） */
    private String extraBadge;
    /** 数据域 (CN / US) */
    private String dataDomain;
}
