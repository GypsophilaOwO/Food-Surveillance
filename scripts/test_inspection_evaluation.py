"""Offline tests for the third v2.3.1 stage. No weights or network required."""
import unittest

import numpy as np
import pandas as pd
from sklearn.metrics import f1_score

from scripts.public_sources import inspection_cohort as cohort
from scripts.public_sources import evaluate_inspections as evaluate


def chi(key, day, status="Pass", text=None, site="47"):
    item = dict(inspection_id=key, license_=site, inspection_date=day, results=status)
    if text is not None:
        item["violations"] = text
    return item


class CohortTests(unittest.TestCase):
    def test_pass_missing_text_does_not_override_known_results(self):
        items = [chi(str(i), "2025-04-01", result) for i, result in enumerate(cohort.OUTCOMES)]
        items += [chi("extra", "2025-04-01", text="notes"), chi("other", "2025-04-01", "No Entry")]
        rows = cohort.events("chi", items)
        self.assertEqual([r["risk_level"] for r in rows], [0, 2, 3, 1])
        self.assertEqual([r["score"] for r in rows], [10, 65, 90, 32])
        self.assertEqual(rows[2]["violation_text"], cohort.EMPTY)
        self.assertEqual(rows[3]["native"], 0)

    def test_nyc_handles_critical_and_thresholds(self):
        items = [dict(camis=str(i), score=str(score), inspection_date="2025-04-01")
                 for i, score in enumerate([13, 13, 14, 21, 28, 55])]
        items[1]["critical_flag"] = "Critical"
        items.append(dict(camis="unscored", inspection_date="2025-04-01"))
        result = cohort.events("nyc", items)
        self.assertEqual([r["risk_level"] for r in result], [0, 1, 1, 2, 3, 3])
        self.assertEqual(result[-1]["score"], 100)

    def test_nyc_groups_violations_in_source_order(self):
        base = dict(camis="11", score="12", inspection_date="2025-04-01")
        items = [dict(base, violation_description=t) for t in ["C", "C", "B", ""]]
        items[-1]["critical_flag"] = "Critical"
        rows = cohort.events("nyc", items)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["violation_text"], "C | B")
        self.assertEqual(rows[0]["risk_level"], 1)

    def test_date_boundary_and_separate_entities(self):
        records = [chi("d", "2025-05-04"), chi("a", "2025-04-01", "Fail"),
                   chi("b", "2025-04-01"), chi("c", "2025-04-02", "Fail", site="48")]
        facts = cohort.prior_by_event(cohort.events("chi", records))
        self.assertTrue(facts["CHI_a"][1]["same_day"])
        self.assertEqual(facts["CHI_a"][1], facts["CHI_b"][1])
        self.assertEqual(facts["CHI_c"][1]["prev_inspections"], 0)
        prior = facts["CHI_d"][1]
        self.assertEqual((prior["prev_inspections"], prior["prev_high_risk_count"],
                          prior["prev_avg_risk_score"], prior["prev_critical_rate"],
                          prior["days_since_last"]), (2, 1, 50., .5, 33))
        records[0]["results"] = "Fail"
        self.assertEqual(cohort.prior_by_event(cohort.events("chi", records))["CHI_d"][1], prior)

    def test_duplicate_inspection_id_fails(self):
        row = chi("x", "2025-04-11")
        with self.assertRaisesRegex(ValueError, "Duplicate inspection"):
            cohort.prior_by_event(cohort.events("chi", [row, row]))

    def test_mapped_labels_are_excluded_from_model_features(self):
        prohibited = {"risk_level", "score", "native", "critical", "risk_score_target", "entity_id"}
        self.assertFalse(prohibited.intersection(evaluate.NUM + evaluate.CAT))


class EvaluationTests(unittest.TestCase):
    def test_three_level_merge_uses_source_results(self):
        d = pd.DataFrame(dict(entity_id=["a"] * 5, city=["CHICAGO"] * 4 + ["NYC"],
                              native=[0, 0, 1, 2, 2], predicted=[0, 1, 2, 0, 3]))
        self.assertEqual(evaluate.native_chicago(d)["confusion"], [[2, 0, 0], [0, 1, 0], [1, 0, 0]])

    def test_cluster_bootstrap_does_not_separate_site_visits(self):
        frame = pd.DataFrame(dict(entity_id=["a", "a", "b"], risk_level=[3, 1, 0], predicted=[2, 1, 0]))
        draws = evaluate.bootstrap_city(frame, np.random.default_rng(4), 80)
        np.testing.assert_array_equal(draws[:, 3, 2], draws[:, 1, 1])
        self.assertTrue((draws[:, 3, 2] + draws[:, 0, 0] == 2).all())

    def test_city_standardization_separates_composition(self):
        d = pd.DataFrame(dict(city=["CHICAGO", "NYC"], entity_id=["a", "b"],
                              risk_level=[3, 3], predicted=[3, 2]))
        new = pd.concat([d, d.iloc[[0]], d.iloc[[0]]])
        c = evaluate.comparisons(d, new, reps=10)
        self.assertEqual(c["old_mix_new_accuracy"], .5)
        self.assertEqual(c["old_mix_delta"], 0.)
        self.assertEqual(c["delta"][0], .25)

    def test_archived_confusions_and_denominators(self):
        ref = cohort.load(cohort.REFERENCE / "comparison.json")
        lock = cohort.load(cohort.REFERENCE / "cohort.json")
        baseline = cohort.load(cohort.ROOT / "frontend/src/pages/trace/inspection-baseline.json")
        self.assertEqual(ref["cohort_sha256"], lock["cohort_sha256"])
        self.assertEqual(ref["legacy"]["confusion"], baseline["confusionMatrix"])
        self.assertEqual(ref["new"]["overall"]["rows"], lock["rows"])
        self.assertEqual(ref["new"]["overall"]["subjects"], lock["sites"])
        for dataset in ["old", "new"]:
            info = ref[dataset]
            matrix = np.array(info["overall"]["confusion"])
            for key in ["cities", "facilities"]:
                np.testing.assert_array_equal(sum(np.array(g["confusion"]) for g in info[key].values()), matrix)
            y, p = np.nonzero(matrix)
            expected = f1_score(y, p, labels=range(4), average="macro", sample_weight=matrix[y, p])
            self.assertAlmostEqual(info["overall"]["macro_f1"], expected)
            self.assertAlmostEqual(info["overall"]["accuracy"], matrix.trace()/matrix.sum())
            self.assertAlmostEqual(info["overall"]["highest_recall"], matrix[3, 3]/matrix[3].sum())


if __name__ == "__main__":
    unittest.main()
