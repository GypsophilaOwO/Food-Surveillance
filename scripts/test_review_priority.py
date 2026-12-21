"""No downloads, database, model weights or personal data needed."""
import copy
import json
import re
from pathlib import Path
import unittest

import numpy as np
import pandas as pd

from scripts.review_priority import ranking as r, report
from scripts.review_priority.models import texts
from scripts.review_priority.cohort import c, MONTHS, PROTOCOL, DOC, sha, cc


class QueueTests(unittest.TestCase):
    def setUp(self):
        self.keys = pd.DataFrame(dict(event=list("abcde"), city=["A"]*5,
                                      day=[f"2026-02-0{d}" for d in range(1, 6)]))
        self.missing = np.array([0, 1, 0, 0, 0], dtype=bool)
        self.values = np.array([.1, np.nan, .2, .8, .3])

    def blocks(self):
        return r.queues(self.keys, self.missing, {r.MAIN: self.values})

    def test_separate_city_month_caps_and_reserved_slots(self):
        self.keys.loc[3, "city"] = "B"
        self.keys.loc[4, "day"] = "2026-03-01"
        blocks = self.blocks()
        self.assertEqual(len(blocks), 3)
        picked = r.select(blocks, 5, 20)
        self.assertEqual(np.flatnonzero(picked["fifo"]).tolist(), [0, 3, 4])
        self.assertEqual(np.flatnonzero(picked[r.MAIN]).tolist(), [2, 3, 4])
        self.assertEqual(blocks[0][r.MAIN].tolist(), [2, 1, 0])
        self.assertEqual(r.capacity(101, 20), 21)

    def test_ties_are_stable_after_shuffle(self):
        self.keys["day"] = "2026-02-01"
        self.values[:] = .5
        expected = sorted("abcde", key=r.tie)
        for seed in (1, 2, 7):
            self.keys = self.keys.sample(frac=1, random_state=seed).reset_index(drop=True)
            block = self.blocks()[0]
            for order in block.values():
                self.assertEqual(self.keys.event.iloc[order].tolist(), expected)

    def test_missing_rows_never_gain_probability(self):
        p = np.full((5, 4), .25)
        with self.assertRaises(ValueError):
            r.priorities(p, self.missing)
        p[1] = np.nan
        s = r.priorities(p, self.missing)
        self.assertAlmostEqual(s["entropy"][0], np.log(4), places=5)
        self.assertTrue(np.isnan(s["risk"][1]))
        for bad in ([0, 0, 0, 0], [0, 1, -.1, .1], [np.nan, 0, 0, 1]):
            p[3] = bad
            with self.assertRaises(ValueError):
                r.priorities(p, self.missing)

    def test_mask_uses_both_text_projections_and_reserves_empty(self):
        frame = pd.DataFrame(dict(violation_text=[c.EMPTY, "Score: 32 grease", "pass", "dust"],
                                  raw=["", "grease closure", "pass", "dust"]))
        masked, blocked, changed = texts(frame)
        self.assertEqual(changed.tolist(), [False, True, True, False])
        self.assertEqual(blocked.tolist(), [True, False, True, False])
        self.assertEqual(masked.raw.iloc[1].strip(), "grease")
        self.assertEqual(masked.violation_text.iloc[1].strip(), "grease")

    def test_zero_denominator_and_missed_records(self):
        first, second = r.select(self.blocks(), 5, 40).values()
        stats = r.metrics(np.zeros(5, bool), self.missing, second, first)
        self.assertIsNone(stats["coverage"])
        self.assertIsNone(stats["delta"])
        self.assertEqual(stats["precision"], 0.)
        high = np.array([True, False, False, True, True])
        stats = r.metrics(high, self.missing, second, first)
        self.assertEqual((stats["gained"], stats["lost"], stats["hits"], stats["missed"]), (1, 1, 1, 2))

    def test_repeated_sites_change_slots_and_recompute_budget(self):
        weights = np.array([0, 2, 1, 1, 2])
        high = np.array([True, False, False, True, True])
        self.assertEqual(r.resampled_hits(self.blocks(), high, self.missing, weights, 50), (0, 1))
        self.assertEqual(r.resampled_hits(self.blocks(), high, self.missing, weights * 0, 20), (0, 0))

    def test_invalid_keys_or_outcome_in_ordering(self):
        with self.assertRaises(ValueError):
            r.queues(self.keys.assign(risk_level=3), self.missing, {})
        self.keys.loc[1, "event"] = "a"
        with self.assertRaises(ValueError):
            self.blocks()

    def test_bootstrap_reproducible_and_empty_strata(self):
        sites = self.keys.assign(entity_id=["s", "t", "u", "s", "v"])
        high = np.array([True, False, False, True, True])
        run = lambda: r.bootstrap(sites, self.blocks(), high, self.missing, 60)
        self.assertEqual(run(), run())
        high[:] = False
        self.assertEqual(run()["valid"], 0)
        self.assertIsNone(run()["intervals"]["delta"])


class ReportTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = json.loads((DOC / "results.json").read_bytes())

    def test_frozen_inputs_and_previously_unused_dates(self):
        self.assertEqual(PROTOCOL, sha(DOC / "protocol.md"))
        self.assertEqual(self.data["protocol"], PROTOCOL)
        self.assertEqual(self.data["cohort"], sha(DOC / "cohort.json"))
        for filename, digest in self.data["source"].items():
            self.assertEqual(sha(Path(report.__file__).with_name(filename)), digest)
        for months, _, _ in cc.WINDOWS.values():
            self.assertTrue(set(months).isdisjoint(MONTHS))
        self.assertTrue(set(cc.rc.BLIND + cc.rc.DEV + cc.fetch.MONTHS).isdisjoint(MONTHS))

    def test_cap_and_group_conservation(self):
        for window in self.data["windows"].values():
            for variant in ("raw", "masked"):
                for methods in window[variant].values():
                    self.assertEqual(len({m["selected"] for m in methods.values()}), 1)
                    self.assertEqual(len({m["missing_selected"] for m in methods.values()}), 1)
                    for m in methods.values():
                        self.assertEqual(m["hits"] + m["missed"], window["highest"])
                        self.assertEqual(m["hits"] - methods["fifo"]["hits"], m["gained"] - m["lost"])
                        self.assertLessEqual(m["hits"], m["selected"])
            for groups in window["groups"].values():
                for method in ("fifo", r.MAIN):
                    for prop in ("rows", "selected", "highest", "hits", "missed", "missing"):
                        self.assertEqual(sum(g[method][prop] for g in groups.values()),
                                         window["raw"]["20"][method][prop])
            self.assertEqual(window["bootstrap"]["valid"], r.REPS)

    def test_page_is_reproducible_and_anonymous(self):
        html = report.PAGE.read_text(encoding="utf-8")
        self.assertEqual(report.render(), html)
        self.assertIn("href={import.meta.env.BASE_URL + 'review-priority-v2.5.html'}", (report.ROOT / "frontend/src/pages/trace/TracePage.tsx")
                      .read_text(encoding="utf-8"))
        payload = re.search(r'<script id="snapshot" type="application/json">(.*?)</script>', html)[1]
        self.assertEqual(set(json.loads(payload)), set(report.WINDOWS))
        for name in ("event", "entity_id", "day", "raw_text", "source_row", "native_result",
                     "violation_text", "dba", "license_", "full_text"):
            self.assertNotIn('"' + name + '"', payload)

    def test_reject_html_and_unexpected_types(self):
        bad = copy.deepcopy(self.data["windows"]["q1"])
        bad["examples"][0]["city"] = "</script>"
        with self.assertRaises(ValueError):
            report.project(bad)
        bad["rows"] = "unexpected"
        with self.assertRaises(ValueError):
            report.project(bad)


if __name__ == "__main__":
    unittest.main()
