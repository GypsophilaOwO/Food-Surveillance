"""Offline tests for python -B -m unittest scripts.test_public_sources."""
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import openpyxl
import pandas as pd

from scripts.public_sources import fetch, screen


class SourceTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)

    def test_offline_hash_and_request_identity(self):
        (self.folder / "raw").mkdir()
        cache = fetch.Snapshot(self.folder, offline=True)
        url = "https://example.org/samples"
        (cache.raw / "x.json").write_bytes(b"[]")
        cache.files["x.json"] = dict(url=url, form=None, label=None, sha256=fetch.digest(b"[]"))
        with patch.object(cache.http, "request", side_effect=AssertionError("went online")):
            self.assertEqual(cache.get("x.json", url), b"[]")
            with self.assertRaisesRegex(ValueError, "Sampling plan changed"):
                cache.get("x.json", url, params={"page": 2})
            with self.assertRaisesRegex(ValueError, "Missing snapshot"):
                cache.get("absent.json", url)
            (cache.raw / "x.json").write_bytes(b"[1]")
            with self.assertRaisesRegex(ValueError, "mismatch"):
                cache.get("x.json", url)

    def test_expand_real_merges_only(self):
        path = self.folder / "book.xlsx"
        wb = openpyxl.Workbook()
        sheet = wb.active
        for row in [["title"], ["subtitle"], ["序号", "抽样编号", "不合格项目"],
                    [1, "X", "甲"], [None, None, "乙"], [2, "Y", "丙"]]:
            sheet.append(row)
        sheet.merge_cells("A4:A5")
        sheet.merge_cells("B4:B5")
        wb.save(path)
        rows = screen.tables(path, expand=True)
        self.assertEqual([(r["抽样编号"], r["不合格项目"]) for r in rows],
                         [("X", "甲"), ("X", "乙"), ("Y", "丙")])
        sheet.append([None, None, "丁"])
        wb.save(path)
        with self.assertRaisesRegex(ValueError, "unexpected continuation"):
            screen.tables(path, expand=True)

    def test_shenzhen_unlisted_failure_and_tableware(self):
        rows = [{"食品分类": kind, "检验结果": status, "抽样单号": str(i), "受检单位名称": "甲",
                 "样品名称": name, "row_number": i}
                for i, (kind, status, name) in enumerate([("餐饮食品", "合格", "馒头"),
                    ("餐饮食品", "不合格：测试", "小碗"), ("饮料", "不合格：测试", "水")], 4)]
        text = "本次公布的抽检信息共3批次。其中，餐饮食品检出不合格样品1批次。"
        with patch.object(screen, "tables", return_value=rows), patch.object(screen, "notice_text", return_value=text):
            r = screen.shenzhen(self.folder)["sz11"]
        self.assertEqual(r["qualified"], 1)
        self.assertEqual(r["failed"], 2)
        self.assertEqual(r["discrepancy_rows"], [6])
        self.assertEqual(r["bowl_plate_failed"], 1)

    def test_nyc_groups_and_flags_conflicting_scores(self):
        rows = pd.DataFrame([dict(camis="1", inspection_date="2025-04-08", inspection_type="A",
                                  critical_flag="Critical", record_date="2026-01-01", score=n, action="cited")
                             for n in ["15", "15", "18", ""]])
        old = pd.DataFrame([dict(entity_id="NYC_1", split="test")])
        with patch.object(screen, "us_data", return_value=(rows, {})):
            out = screen.nyc(self.folder, old)
        self.assertEqual((out["no_score"], out["subject_days"], out["differing_scores"]), (1, 1, 1))
        self.assertEqual(out["overlap_rows"], {"test": 1})

    def test_chicago_keeps_two_ids_on_one_day_and_excludes_non_inspections(self):
        rows = pd.DataFrame([dict(inspection_date="2025-04-04", inspection_id=str(i), license_=license_id,
                                  results=status, violations="")
                             for i, (license_id, status) in enumerate(
                                 [("17", "Fail"), ("17", "Pass"), ("0", "Fail"), ("2", "No Entry")])])
        old = pd.DataFrame([dict(entity_id="CHI_17.0", split="train")])
        with patch.object(screen, "us_data", return_value=(rows, {})):
            out = screen.chicago(self.folder, old)
        self.assertEqual(out["same_day_different_results"], 1)
        self.assertEqual(out["overlap_rows"], {"train": 2})
        self.assertEqual(out["missing_description"]["Fail"], 1)
        self.assertEqual((out["invalid_license_in_scope"], out["skipped_by_result"]), (1, 1))

    def test_off_exact_tokens_and_traces(self):
        products = [dict(code=str(i), product_name=str(i), countries_tags=["en:united-states"],
                         allergens_tags=["en:peanuts"], ingredients_text="abc", traces_tags=["en:nuts"])
                    for i in range(100)]
        products[0]["allergens_tags"] = ["en:peanuts", "en:nuts"]
        previous = {("1", "abc"): [(12, "1", "1")], ("2", "abc"): [(3, "1", "1"), (7, "1", "1")]}
        with patch.object(screen, "read", return_value={"products": products}):
            result, review = screen.off(self.folder, previous)
        self.assertEqual(result["peanut"]["no_nuts_tag_among_peanut"], 99)
        self.assertEqual(result["shared_codes"], 100)
        self.assertEqual(review, [(12, 2, 1)])
        self.assertFalse(screen.off_eligible(products[0]))

    def test_unseen_subjects_do_not_count_same_day_as_followup(self):
        old = pd.DataFrame([dict(entity_id="known", split="val")])
        events = pd.DataFrame({"entity": ["known", "A", "A", "B", "B"],
                               "inspection_date": ["01", "02", "02", "04", "05"]})
        result = screen.history_match(events, old)
        self.assertEqual(result["overlap_rows"], {"unseen": 4, "val": 1})
        self.assertEqual(result["unseen_subjects"], 2)
        self.assertEqual(result["unseen_same_day_rows"], 2)
        self.assertEqual(result["unseen_multi_date_subjects"], 1)

    def test_nutrient_percent_does_not_supply_mass(self):
        row = [""] * 36
        row[7], row[9], row[32] = "123kJ", "0g", "25g"
        with patch.object(screen, "read", return_value={"currentPage": 1, "list": [row]}):
            result = screen.nutrition(self.folder)["numeric_with_units"]
        self.assertEqual(result["fat_g"], len(fetch.CATEGORIES))
        self.assertEqual(result["saturated_pct"], 0)

    def test_archived_screen_reconciles(self):
        folder = screen.ROOT / "docs" / "public-sources-v2.3.1"
        report = json.loads((folder / "screen.json").read_bytes())
        files = json.loads((folder / "manifest.json").read_bytes())
        self.assertEqual(len(files), report["response_count"])
        self.assertEqual(len(files), 71)
        self.assertEqual(report["shanghai"]["declared"], [1341, 1335, 6])
        self.assertEqual(report["samr"]["distinct_failed_ids"], report["samr"]["declared_failed"])
        for key in ("sz10", "sz11"):
            part = report["shenzhen"][key]
            self.assertEqual(part["declared"], part["qualified"] + part["failed"])
            self.assertEqual(part["failed"] - part["notice_listed"], sum(part["attachment_minus_notice"].values()))
        for key in ("chicago", "nyc"):
            part = report[key]
            self.assertEqual(sum(part["months"].values()), part["rows"])
            self.assertEqual(part["subjects"], part["overlap_subjects"] + part["unseen_subjects"])
            self.assertEqual(sum(part["overlap_rows"].values()), part.get("usable_rows", part.get("subject_days")))
        self.assertEqual(sum(report["fda"]["status"].values()), report["fda"]["rows"])
        screen.check_reference(folder, report)
        with self.assertRaisesRegex(ValueError, "Different aggregate"):
            screen.check_reference(folder, dict(report, version="changed"))


if __name__ == "__main__":
    unittest.main()
