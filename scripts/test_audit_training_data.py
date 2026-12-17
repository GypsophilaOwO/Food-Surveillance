"""Run with python -B -m unittest scripts.test_audit_training_data."""
import ast
import csv
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import pandas as pd

from scripts import audit_training_data as audit


def food(**changes):
    row = dict.fromkeys(audit.FOOD_COLS, 0)
    row.update(product_name="甲", text="甲 | dairy | milk", category_group="dairy",
               ingredient_count=1, nutriscore_grade="a", split="train")
    row.update(changes)
    return row


class AuditTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.path = self.folder / "input.csv"

    def write_rows(self, *records):
        with self.path.open("w", encoding="utf-8-sig", newline="") as f:
            writer = csv.writer(f)
            writer.writerow(audit.FOOD_COLS)
            writer.writerows(records)

    def test_parser_comparison_preserves_nul_multiline_and_record_order(self):
        self.write_rows(food(text="甲\n乙\0丙").values(), food(split="val").values(),
                        food(split="test").values())
        raw, d = audit.read_clean(self.path, False)
        self.assertEqual(raw.text[0], "甲\n乙\0丙")
        ledger = audit.Ledger(d)
        fields = audit.profile(raw, d, ledger)
        self.assertEqual(fields["text"]["nul"], 1)
        self.assertEqual(ledger.export(self.folder, "case")["actions"]["hold"], 1)
        rows = pd.read_csv(self.folder / "case_rows.csv")
        self.assertEqual(rows.record_no.tolist(), [2, 3, 4])

    def test_bad_width_or_numeric_never_silently_dropped(self):
        self.write_rows([1])
        with self.assertRaisesRegex(ValueError, "列数"):
            audit.read_clean(self.path, False)
        for value in ("", "nan", "inf", "abc"):
            self.write_rows(food(fat_100g=value).values(), food(split="val").values(),
                            food(split="test").values())
            with self.assertRaisesRegex(ValueError, "fat_100g"):
                audit.read_clean(self.path, False)

    def test_keep_train_copy_even_when_test_comes_first(self):
        d = pd.DataFrame([food(split="test"), food(), food(split="val", text="same name")])
        ledger = audit.Ledger(d)
        stats = audit.check_repeats(d, d, ledger, False)
        self.assertEqual(ledger.first.tolist(), ["3", "", ""])
        self.assertEqual(stats["exact"]["train_test"]["right_rows"], 1)
        self.assertEqual(stats["inputs"]["train_val"]["right_rows"], 0)
        self.assertEqual(stats["name"]["train_val"]["right_rows"], 1)
        self.assertEqual(ledger.priority.tolist(), [2, 0, 0])

    def test_conflict_is_not_duplicate_and_priorities_do_not_double_count(self):
        d = pd.DataFrame([food(), food(split="val", risk_level=1), food(split="test")])
        ledger = audit.Ledger(d)
        stats = audit.check_repeats(d, d, ledger, False)
        self.assertEqual(stats["inputs"]["conflicting_groups"], 1)
        self.assertEqual(ledger.marks["conflict"]["count"], 3)
        self.assertEqual(ledger.export(self.folder, "case")["actions"], {"review": 2, "hold": 1})

    def test_cn_missing_raw_is_a_sensitivity_check(self):
        d = pd.DataFrame([food(), food(risk_level=1, nutriscore_grade="c"),
                          food(risk_level=3, nutriscore_grade="e")])
        ledger = audit.Ledger(d)
        self.assertEqual(audit.cn_replay(d, ledger).tolist(), [0, 0, 0])
        self.assertEqual(ledger.marks["cn_raw_unknown"]["count"], 2)
        self.assertEqual(ledger.marks["cn_unexplained"]["count"], 1)

    def test_off_thresholds_and_rounding_tolerance(self):
        d = pd.DataFrame([food(), food(sodium_100g=.9, additives_n=1),
                          food(cross_rule_hits=1, additives_n=1),
                          food(high_concern_additives=3, nova_label=3)])
        self.assertEqual(audit.off_risk(d).tolist(), [0, 1, 2, 3])
        d = pd.DataFrame([food(fat_100g=33, sugars_100g=68, saturated_fat_100g=33.1),
                          food(fat_100g=33, sugars_100g=68.01, saturated_fat_100g=33.11)])
        ledger = audit.Ledger(d)
        audit.check_food(d, "food_us", ledger, {})
        self.assertEqual(ledger.marks["mass"]["count"], 1)
        self.assertEqual(ledger.marks["saturated"]["count"], 1)

    def test_history_is_entity_local_and_score_is_city_specific(self):
        row = dict(city="CHICAGO", entity_id="CHI_1", facility_category="other",
                   inspection_category="other", baseline_risk_tier=2, prev_inspections=0,
                   prev_high_risk_count=0, prev_avg_risk_score=20, prev_critical_rate=0,
                   days_since_last=180, violation_text=audit.EMPTY_TEXT, split="train",
                   risk_score_target=90, risk_level=3)
        ny = dict(row, city="NYC", entity_id="NYC_2", risk_score_target=20, risk_level=1)
        second = dict(row, prev_inspections=1, prev_high_risk_count=1, prev_avg_risk_score=90,
                      prev_critical_rate=1, days_since_last=0, risk_score_target=10, risk_level=0)
        d = pd.DataFrame([row, ny, second])
        with patch.object(audit, "cross_city", return_value={}):
            ledger = audit.Ledger(d)
            audit.check_inspection(d, ledger)
            self.assertEqual(ledger.priority.tolist(), [0, 0, 1])
            d.loc[2, "prev_avg_risk_score"] = 10
            d.loc[1, "risk_level"] = 2
            ledger = audit.Ledger(d)
            audit.check_inspection(d, ledger)
            self.assertEqual(ledger.priority.tolist(), [0, 2, 2])

    def test_primary_groups_and_secondary_entity_overlap(self):
        d = pd.DataFrame(dict(entity_id=[str(i // 3) for i in range(120)],
                              prev_inspections=[0, 1, 2] * 40, risk_level=[0, 1, 2, 3] * 30))
        split = audit.primary_split(d, "inspection")
        self.assertEqual(split.groupby(d.entity_id).nunique().max(), 1)
        self.assertEqual(set(split), set(audit.SPLITS))
        result = audit.entity_overlap(d.iloc[[1, 4]], d.iloc[[0, 2, 6]])
        self.assertEqual((result["shared_keys"], result["right_rows"],
                          result["right_before_left_by_history"]), (1, 2, 1))

    def test_input_contract_matches_training_sources(self):
        for name, numeric, category in [
            ("food", audit.FOOD_NUM, ["category_group"]),
            ("inspection", audit.INS_NUM, ["city", "facility_category", "inspection_category"]),
        ]:
            path = audit.DL / f"train_{name}_model.py"
            module = ast.parse(path.read_text(encoding="utf-8-sig"))
            cols = {stmt.targets[0].id: ast.literal_eval(stmt.value) for stmt in module.body
                    if isinstance(stmt, ast.Assign) and isinstance(stmt.targets[0], ast.Name)
                    and stmt.targets[0].id in ("NUM_COLS", "CAT_COLS")}
            self.assertEqual(cols, dict(NUM_COLS=numeric, CAT_COLS=category))

    def test_review_queue_lists_each_exception_once_with_holds_first(self):
        d = pd.DataFrame([food(), food(split="val"), food(split="test")])
        ledger = audit.Ledger(d)
        ledger.flag("flag", "复核依据", [True, False, True])
        ledger.flag("error", "隔离依据", [False, False, True], "hold")
        ledger.flag("info", "提示", [True, True, True], "retain")
        result = ledger.export(self.folder, "x")
        audit.export_queue({"x": dict(result, file="x.csv")}, self.folder)
        with (self.folder / "review_queue.csv").open(encoding="utf-8-sig", newline="") as f:
            rows = list(csv.reader(f))[1:]
        self.assertEqual(rows, [["隔离", "x.csv", "4", "test", "", "复核依据 / 隔离依据"],
                                ["复核", "x.csv", "2", "train", "", "复核依据"]])

    def test_report_escapes_html_in_aggregate_values(self):
        path = self.folder / "report.html"
        audit.render({"item": "</script><img src=x>"}, path)
        html = path.read_text(encoding="utf-8")
        self.assertNotIn("__AUDIT_JSON__", html)
        self.assertNotIn("</script><img", html)


if __name__ == "__main__":
    unittest.main()
