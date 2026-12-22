package com.campus.foodsurveillance.vo;

import java.util.List;
import java.util.Map;

/** Only aggregate feedback may leave the learning service. Nothing here is a live policy. */
public record ReviewLearningVO(int scanned, int excluded, Map<String, Integer> exclusions,
                               int duplicates, boolean limited, List<Group> groups) {
    public record Group(String version, int usable, int raisedToHigh, int alreadyFlagged,
                        int unflagged, int missed, String status, Double candidate,
                        Replay training, Replay validation) {}

    public record Replay(int samples, int misses, Integer alerts, Integer captured) {}
}
