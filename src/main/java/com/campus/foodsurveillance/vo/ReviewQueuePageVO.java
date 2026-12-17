package com.campus.foodsurveillance.vo;

import java.util.List;
import java.util.Map;

/** 在标准分页字段外附带同一快照的统计，切换复核状态时保留其余各栏数量。 */
public final class ReviewQueuePageVO extends PageResultVO<Map<String, Object>> {
    private final Map<String, Object> summary;

    public ReviewQueuePageVO(List<Map<String, Object>> records, long total, long page, long size,
                             Map<String, Object> summary) {
        super(records, total, page, size, (total + size - 1) / size);
        this.summary = summary;
    }

    public Map<String, Object> getSummary() {
        return summary;
    }
}
