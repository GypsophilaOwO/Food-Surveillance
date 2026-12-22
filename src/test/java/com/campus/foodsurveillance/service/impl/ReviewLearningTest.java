package com.campus.foodsurveillance.service.impl;

import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class ReviewLearningTest {
    private static ReviewLearning.Sample sample(int i, long stall, double signal, boolean raised, boolean alerted) {
        var time = LocalDateTime.of(2026, 1, 1, 9, 0).plusDays(i);
        return new ReviewLearning.Sample(stall, time, time.plusHours(1), "case" + i, signal, alerted, raised);
    }

    private static List<ReviewLearning.Sample> cohort(double validationSignal) {
        var rows = new ArrayList<ReviewLearning.Sample>();
        for (int i = 0; i < 20; i++) {
            rows.add(sample(i, 1 + i % 2, i < 3 ? .16 : i == 3 ? .12 : .02, i < 3, false));
        }
        for (int i = 20; i < 30; i++) {
            rows.add(sample(i, 3, i < 22 ? validationSignal : .02, i < 22, false));
        }
        return rows;
    }

    @Test void validationNeverSelectsTheCandidateOrCountsExistingFlags() {
        var rows = cohort(.16);
        rows.add(sample(19, 1, .42, true, true));
        var pass = ReviewLearning.fit("v", rows);
        assertEquals(.15, pass.candidate());
        assertEquals(20, pass.training().samples());
        assertEquals(3, pass.training().alerts());
        assertEquals(10, pass.validation().samples());
        assertEquals(2, pass.validation().captured());
        assertEquals(6, pass.raisedToHigh());
        assertEquals(1, pass.alreadyFlagged());
        assertEquals(5, pass.missed());
        assertEquals("READY_FOR_REVIEW", pass.status());
        var fail = ReviewLearning.fit("v", cohort(.11));
        assertEquals(pass.candidate(), fail.candidate());
        assertEquals("NOT_PASSED", fail.status());
        assertEquals(0, fail.validation().captured());
    }

    @Test void excludesCrossedStallsAndLateDecisions() {
        var rows = cohort(.18);
        var late = rows.get(4);
        rows.set(4, new ReviewLearning.Sample(late.stall(), late.inspected(), rows.get(20).inspected(),
                late.description(), .18, false, false));
        rows.set(1, sample(1, 3, .19, true, false));
        rows.set(21, sample(21, 1, .18, true, false));
        var group = ReviewLearning.fit("v", rows);
        assertEquals(18, group.training().samples());
        assertEquals(9, group.validation().samples());
        assertEquals("COLLECTING", group.status());
        assertNull(group.candidate());
        assertNull(group.validation().alerts());
    }

    @Test void requiresDiverseCorrectionsAndRejectsExcessWorkload() {
        var rows = cohort(.17);
        rows.set(1, sample(1, 1, .16, true, false));
        assertEquals("NO_CANDIDATE", ReviewLearning.fit("v", rows).status());
        rows = cohort(.17);
        rows.set(4, sample(4, 1, .16, false, false));
        rows.set(5, sample(5, 1, .16, false, false));
        assertEquals("NO_CANDIDATE", ReviewLearning.fit("v", rows).status());
        rows = cohort(.17);
        rows.set(24, sample(24, 3, .16, false, false));
        assertEquals("NOT_PASSED", ReviewLearning.fit("v", rows).status());
        rows.set(24, sample(24, 1, .16, false, false));
        assertEquals("NEEDS_VALIDATION", ReviewLearning.fit("v", rows).status());
    }
}
