"""Small offline contract tests. Fictional inputs here never enter the public evaluation."""
import json
import tempfile
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

from scripts.public_sources import compat_cohort as cc, compat_model as cm
from scripts.public_sources.inspection_cohort import EMPTY


class FakePredictor(cm.Predictor):
    def __init__(self):
        self.lock = {"review_confidence": .78}

    def _ft(self, df):
        return np.ones(len(df)), np.full(len(df), .8)

    def _xgb(self, df, *, compact=False):
        return np.full(len(df), 2 if compact else 3), np.full(len(df), .9)


class CompatibilityTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.model = FakePredictor()
        self.raw = dict(inspection_id="1", license_="2", inspection_date="2026-05-02",
                        violations="1. Check 7-38-123 context", facility_type="Cafe")
        self.path = self.folder / "chi_2026-05.json"
        self.hashes = self.write([self.raw])
        self.row = dict(entity_id="CHI_2.0", event="CHI_1", city="CHICAGO", day="2026-05-02",
                        violation_text="1. Check  context", baseline_risk_tier=2.,
                        facility_category="cafe_bakery_drinks", inspection_category="other",
                        prev_inspections=0, prev_high_risk_count=0, prev_avg_risk_score=20.,
                        days_since_last=180, prev_critical_rate=0.)
        self.nyc = dict(self.row, city="NYC", entity_id="NYC_2", event="NYC_2_2026-05-02")

    def write(self, rows):
        self.path.write_text(json.dumps(rows), encoding="utf-8")
        return {self.path.name: cm.sha(self.path)}

    def table(self, *rows):
        return cm.catalog(cm.official(pd.DataFrame(rows), self.folder, self.hashes))

    def test_short_raw_and_untrusted_metadata(self):
        df = self.table(dict(self.row, risk_level=3, native_result="Fail", split="test",
                             full_text="not from the source", critical=1, score=90, route="FT_NYC"))
        pd.testing.assert_frame_equal(df, self.table(self.row))
        self.assertEqual(df.raw.item(), self.raw["violations"])
        self.assertEqual(df.route.item(), "XGB_RAW")

    def test_recover_tail_after_900(self):
        text = "a" * 900 + " complete tail"
        self.hashes = self.write([dict(self.raw, violations=text)])
        df = self.table(dict(self.row, violation_text=text[:900]))
        self.assertEqual(df.raw.item(), text)

    def test_hash_and_duplicate_rejection(self):
        self.write([dict(self.raw, violations="tampered")])
        with self.assertRaisesRegex(ValueError, "Unverified"):
            self.table(self.row)
        self.hashes = self.write([self.raw, self.raw])
        with self.assertRaisesRegex(ValueError, "Ambiguous"):
            self.table(self.row)

    def test_bad_public_linkage_breaks_batch(self):
        for name, value in [("event", "CHI_88"), ("entity_id", "CHI_3.0"), ("day", "2026-05-03"),
                            ("day", "2026-05-44"), ("violation_text", ""), ("facility_category", "other"),
                            ("days_since_last", 0), ("baseline_risk_tier", 3.), ("city", "UNKNOWN")]:
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.table(dict(self.row, **{name: value}))
        with self.assertRaises(ValueError):
            self.table(dict(self.nyc, event="NYC_3_2026-05-02"))

    def test_historical_even_with_full_text(self):
        self.path = self.folder / "chi_2017-11.json"
        day = "2017-11-30"
        self.hashes = self.write([dict(self.raw, inspection_date=day)])
        df = self.table(dict(self.row, day=day))
        values = self.model.compare(df, df.index)
        self.assertEqual(values.route.item(), "FT_HISTORICAL")
        self.assertEqual(values.predicted.item(), 1)
        self.assertEqual(values.direct.item(), 3)

    def test_mixed_order_repeats_unknown(self):
        df = self.table(self.row, self.nyc)
        requested = [self.nyc["event"], "CHI_1", "invalid", "CHI_1"]
        view = self.model.predict(df, requested)
        self.assertEqual(view.route.tolist(), ["FT_NYC", "XGB_RAW", "UNVERIFIED", "XGB_RAW"])
        self.assertEqual(view.predicted.dropna().tolist(), [1, 3, 3])
        self.assertTrue(pd.isna(view.confidence[2]) and pd.isna(view.predicted[2]))
        self.assertEqual(view.review[2], "UNVERIFIED_SOURCE")
        self.assertTrue(self.model.predict(df, ["missing"]).predicted.isna().all())
        with self.assertRaises(ValueError):
            self.model.compare(df, requested)

    def test_missing_only_counted_in_forced_metrics(self):
        self.hashes = self.write([dict(self.raw, violations="  ")])
        table = self.table(dict(self.row, violation_text=EMPTY))
        self.assertEqual(self.model.compare(table, table.index).predicted.item(), 3)
        out = self.model.predict(table, table.index)
        self.assertTrue(out.predicted.isna().all() and out.confidence.isna().all())
        self.assertEqual(out.status.item(), "MISSING_DESCRIPTION")

    def test_official_results_cannot_change_grades(self):
        df = self.table(self.row, self.nyc)
        grades = self.model.compare(df, df.index)
        flagged = cm.present(grades, .78, ["Fail", 28], df.city)
        below = cm.present(grades, .78, ["Pass", 27], df.city)
        self.assertEqual(flagged.predicted.tolist(), below.predicted.tolist())
        self.assertEqual(flagged.review.tolist(), ["SOURCE_FAIL", "SOURCE_SCORE_CONFLICT"])
        self.assertEqual(below.review.tolist(), ["", ""])

    def test_no_month_reuse_or_lock_overwrite(self):
        windows = [set(cc.fetch.MONTHS), set(cc.rc.DEV), set(cc.rc.BLIND),
                   *(set(months) for months, _, _ in cc.WINDOWS.values())]
        self.assertEqual(sum(map(len, windows)), len(set.union(*windows)))
        path = self.folder / "lock.json"
        cc.freeze(path, {"v": 1})
        with self.assertRaisesRegex(ValueError, "Lock changed"):
            cc.freeze(path, {"v": 2})
        self.assertEqual(cm.load(path), {"v": 1})


if __name__ == "__main__":
    unittest.main()
