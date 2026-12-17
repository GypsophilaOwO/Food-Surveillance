"""Offline regression checks. No original weights, raw responses, or databases are required."""
import json
import tempfile
import unittest
import zipfile
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import numpy as np
import pandas as pd
import torch
from sklearn.metrics import f1_score

from scripts.public_sources import repair_cohort as rc, repair_model as model, repair_evaluation as ev
import prepare_datasets as prep
import prepare_chinese_datasets as cn
from context_negation import analyze_context_assertions
from data_quality import food_partitions, food_for_training, grouped
from inspection_evidence import LEGACY_EMPTY, MISSING_TEXT, missing_description, review_reason
from semantic_encoder import training_signature
from train_food_model import masked_allergen_loss
from calibration import fit_allergen_conformal_risk_control
from train_inspection_model import training_frame


class HistoryTests(unittest.TestCase):
    def test_same_day_is_atomic_and_prior_is_entity_local(self):
        history = pd.DataFrame(dict(site=["a"]*4 + ["b"], day=pd.to_datetime([
            "2025-01-01 23:00", "2025-01-02 03:00", "2025-01-02 17:00",
            "2025-01-04 00:00", "2025-01-02 17:00"]),
            risk_level=[1, 3, 2, 0, 0], risk_score_target=[32, 90, 65, 10, 10], is_critical_event=[0, 1, 1, 0, 0]))
        out = prep.compute_prior_history(history, "site", "day")
        self.assertEqual(out.prev_inspections.tolist(), [0, 1, 1, 3, 0])
        self.assertEqual(out.prev_high_risk_count.tolist(), [0, 0, 0, 2, 0])
        self.assertEqual(out.prev_critical_rate.tolist(), [0, 0, 0, .6667, 0])
        self.assertEqual(out.days_since_last.tolist(), [180, 1, 1, 2, 180])
        self.assertEqual(out.prev_avg_risk_score.tolist(), [20, 32, 32, 62.33, 20])

    def test_legacy_repair_propagates_group_anchor_not_current_result(self):
        df = pd.DataFrame(dict(entity_id=["a"]*3, split="train", violation_text=[None, LEGACY_EMPTY, "mice"],
                               days_since_last=[180, 0, 0], prev_inspections=[0, 1, 2],
                               prev_high_risk_count=[0, 1, 1], prev_avg_risk_score=[20, 90, 50],
                               prev_critical_rate=[0., 1., .5]))
        fixed = training_frame(df)
        self.assertEqual(fixed.prev_inspections.tolist(), [0, 0, 0])
        self.assertEqual(fixed.prev_avg_risk_score.tolist(), [20, 20, 20])
        self.assertEqual(fixed.violation_text.tolist(), [MISSING_TEXT, MISSING_TEXT, "mice"])
        with self.assertRaises(ValueError):
            training_frame(df.assign(split=["train", "test", "train"]))
        with self.assertRaises(ValueError):
            training_frame(df.iloc[1:])

    def test_new_cleaning_preserves_source_facts_and_long_text(self):
        n = 30
        with tempfile.TemporaryDirectory() as tmp, patch.object(prep, "DATA_DIR", tmp):
            ny = Path(tmp) / "DOHMH_New_York_City_Restaurant_Inspection_Results_20261127.csv"
            pd.DataFrame({"CAMIS": range(100, 100+n), "DBA": "a", "CUISINE DESCRIPTION": "Asian",
                          "INSPECTION DATE": "10/20/2025", "VIOLATION DESCRIPTION": None,
                          "CRITICAL FLAG": "Critical", "SCORE": 35, "INSPECTION TYPE": "Cycle"}).to_csv(ny, index=False)
            text = "word " * 300 + "final"
            raw = pd.DataFrame({"Inspection ID": range(n), "License #": range(1, n+1), "Facility Type": "Cafe",
                                "Inspection Type": "Canvass", "Inspection Date": "05/01/2025", "Results": "Fail",
                                "DBA Name": "B", "Risk": "Risk 1 (High)", "Violations": [text] + [None]*(n-1)})
            with zipfile.ZipFile(Path(tmp) / "archive.zip", "w") as archive:
                archive.writestr("food-inspections.csv", raw.to_csv(index=False))
            df = pd.read_csv(prep.prepare_inspections()["file"])
            self.assertEqual(len(df), 2*n)
            self.assertEqual(df.description_missing.sum(), 2*n-1)
            self.assertEqual(df.loc[df.source_key.eq("CHI_0"), "violation_text"].item(), text)
            self.assertTrue(df.loc[df.city.eq("NYC"), "native_score"].eq(35).all())
            self.assertTrue(df.loc[df.city.eq("CHICAGO"), "native_result"].eq("Fail").all())
            self.assertTrue(df.source_key.is_unique)
            self.assertTrue(df.risk_level.eq(3).all())

    def test_grouping_across_partitions(self):
        df = pd.DataFrame(dict(entity_id=np.repeat(np.arange(200), 5)))
        first, rest = grouped(df, .2)
        second, last = grouped(rest, .5)
        self.assertEqual(sum(x.entity_id.nunique() for x in (first, second, last)), 200)
        with self.assertRaises(ValueError):
            grouped(df.assign(entity_id=None), .2)


class FoodTests(unittest.TestCase):
    def test_food_links_are_transitive_and_nul_is_repaired_before_deduplication(self):
        data = pd.DataFrame(dict(product_name=["Ａ", "a", "C"] + [str(i) for i in range(30)],
                                 category_group="other", split="train",
                                 text=["x\0y", "b", "c"] + [str(i) for i in range(30)],
                                 code=["a", "x", "x"] + [str(i) for i in range(30)]))
        df = food_partitions(pd.concat([data.iloc[[0]].assign(split="test"), data], ignore_index=True))
        self.assertEqual(len(df), len(data))
        self.assertEqual(df.iloc[0].text, "xy")
        self.assertEqual(df.iloc[:3].food_group.nunique(), 1)
        self.assertEqual(df.groupby("food_group").split.nunique().max(), 1)

    def test_off_labels_and_context_keep_peanuts_distinct(self):
        tags = pd.Series(["en:peanuts", "Coconuts", "tree nuts", "Walnuts, peanuts", None])
        lookup = dict(prep.ALLERGEN_KEYS)
        self.assertEqual(prep.declaration_masks(tags, lookup["nuts"]).tolist(), [False, False, True, True, False])
        self.assertEqual(prep.declaration_masks(tags, lookup["peanuts"]).tolist(), [True, False, False, True, False])
        self.assertEqual(prep.map_off_category("Snacks, Almonds"), "plant_protein_nuts")
        actual = analyze_context_assertions("Peanuts. May contain walnuts.")
        self.assertEqual(actual["presentAllergens"], ["花生"])
        self.assertEqual(actual["mayContainAllergens"], ["坚果类"])

    def test_raw_off_schema_keeps_barcodes_and_unknowns(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(prep, "DATA_DIR", tmp):
            raw = pd.DataFrame({"code": [f"000{i}" for i in range(50)], "product_name": [f"S {i}" for i in range(50)],
                                "last_modified_t": 123, "brands": "b", "countries_en": "United States",
                                "ingredients_text": "oats water salt", "categories_en": "Snacks, Almonds",
                                "allergens_en": ["Peanuts", None] * 25, "traces_en": "Nuts", "additives_en": "",
                                "additives_n": 0, "nutriscore_grade": "a", "nova_group": 1,
                                "energy-kcal_100g": 180, "fat_100g": 2, "saturated-fat_100g": 1, "sugars_100g": 2,
                                "proteins_100g": 1, "sodium_100g": 0.5})
            raw.to_csv(Path(tmp) / "en.openfoodfacts.org.products.csv.gz", sep="\t", index=False)
            d = food_for_training(prep.prepare_open_food_facts()["file"])
            self.assertTrue(d.code.str.startswith("000").all())
            self.assertTrue(d.trace_nuts.eq(1).all())
            self.assertTrue(d.loc[d.declaration_known, "allergen_nuts"].eq(0).all())
            self.assertTrue(d.loc[~d.declaration_known, "allergen_nuts"].eq(-1).all())
            self.assertTrue(d.loc[d.declaration_known, "allergen_peanuts"].eq(1).all())

    def test_cn_recipe_metadata_without_composition_is_explicit(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(cn, "DATA_DIR", tmp), patch.object(
                cn, "DOWNLOADS_DIR", tmp), patch.object(cn, "XCF_FULL_PATH", str(Path(tmp)/"absent")), patch.object(
                cn, "XCF_SAMPLE_PATH", str(Path(tmp)/"recipes.jsonl")):
            with open(cn.XCF_SAMPLE_PATH, "w", encoding="utf-8") as out:
                for i in range(50):
                    out.write(json.dumps(dict(name=f"家常菜品{i}", dish=f"菜品{i}",
                                              recipeIngredient=["番茄 200克", "鸡蛋 50克"])) + "\n")
            cn.build()
            frame = pd.read_csv(Path(tmp)/"chinese_food_clean.csv")
            self.assertTrue(frame.source_key.is_unique)
            self.assertTrue(frame.composition_sha256.isna().all())
            self.assertTrue(frame.has_raw.eq(False).all())
            self.assertTrue(frame.nutrition_method.eq("weighted_with_fallback").all())

    def test_unknown_targets_have_zero_gradient(self):
        logits = torch.tensor([[.5, .3, .2]], requires_grad=True)
        loss = masked_allergen_loss(logits, torch.tensor([[1., -1., 0.]]))
        loss.backward()
        self.assertEqual(logits.grad[0, 1].item(), 0)
        self.assertLess(logits.grad[0, 0].item(), 0)
        self.assertGreater(logits.grad[0, 2].item(), 0)
        self.assertEqual(masked_allergen_loss(logits, torch.full_like(logits, -1.)).item(), 0.)

    def test_missing_nut_label_does_not_cancel_positive_peanuts(self):
        p = np.tile([.99, .01], (20, 1))
        y = np.tile([1, -1], (20, 1))
        crc = fit_allergen_conformal_risk_control(p, y, p, y)
        self.assertEqual(crc["testKnownLabels"], 20)
        self.assertEqual(crc["testAllergenRecall"], 1.)
        self.assertEqual(crc["testAvgPredictedAllergens"], 1.)


class IndependentTests(unittest.TestCase):
    def test_missing_and_explicit_clean_are_distinct(self):
        for raw in [" \n\t", "。。", "N/A", LEGACY_EMPTY, "暂无描述", None, MISSING_TEXT]:
            self.assertTrue(missing_description(raw))
            self.assertIn("MISSING_DESCRIPTION", review_reason(raw, .999, .78))
        for raw in ["未发现交叉污染", "无违规", "No violations except mice"]:
            self.assertFalse(missing_description(raw))
        self.assertIn("SOURCE_FAIL", review_reason("inspected", .95, .78, "Fail"))
        self.assertIn("SOURCE_CONDITIONAL", review_reason("checked", .95, .78, "Pass w/ Conditions"))
        self.assertIn("LOW_CONFIDENCE", review_reason("checked", .77, .78))
        self.assertFalse(review_reason("checked", .78, .78))

    def test_assisted_view_does_not_publish_missing_grade_or_overwrite_results(self):
        df = pd.DataFrame(dict(city=["CHICAGO", "NYC"], day="2026-06-01", source="raw", source_row=[1, 2],
                               native_result=["Fail", 33], full_text=["", "mice"], predicted=[0, 1],
                               confidence=[.98, .92], review=["MISSING_DESCRIPTION|SOURCE_FAIL", ""]))
        out = ev.reconcile(df)
        self.assertTrue(pd.isna(out.iloc[0].predicted))
        self.assertEqual(out.native_result.tolist(), ["Fail", 33])
        self.assertEqual(out.status.tolist(), ["MISSING_DESCRIPTION", "REVIEW"])
        self.assertEqual(out.iloc[1].predicted, 1)
        self.assertEqual(df.predicted.tolist(), [0, 1])
        with self.assertRaises(ValueError):
            ev.reconcile(df.drop(columns="source_row"))

    def test_no_score_or_identity_features_and_full_text(self):
        df = pd.DataFrame(dict(violation_text=["a"*901, "a"*901 + " priority citation"],
                               inspection_category="routine_cycle", facility_category="other", baseline_risk_tier=1))
        self.assertListEqual(df.columns.tolist(), model.FEATURES)
        before, after = model.features(df)
        self.assertFalse(np.array_equal(before, after))
        with self.assertRaises(ValueError):
            model.features(df.assign(risk_level=3, results="Fail"))
        self.assertTrue(set(rc.DEV).isdisjoint(rc.BLIND + rc.fetch.MONTHS))

    def test_training_signature_checks_every_position_and_model(self):
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp)/"tokenizer.json").write_bytes(b"test")
            path = Path(tmp)/"model.onnx"
            path.write_bytes(b"x")
            enc = SimpleNamespace(loaded=True, backend="onnx_int8_cpu", max_length=96, model_dir=tmp, onnx_path=path)
            texts = ["a"]*1000
            first = training_signature(texts, enc)
            texts[1] = "b"
            self.assertNotEqual(training_signature(texts, enc), first)
            path.write_bytes(b"y")
            self.assertNotEqual(training_signature(["a"]*1000, enc), first)

    def test_paired_draws_and_totals(self):
        df = pd.DataFrame(dict(city=["NYC"]*4, entity_id=["a","a","b","c"], risk_level=[0,1,2,3],
                               baseline=[0,2,3,3], predicted=[0,2,3,3]))
        self.assertEqual(ev.paired(df)["delta_ci"], [[0.,0.]]*3)
        ref = rc.load(rc.DOC / "results.json")
        for key in ["original", "third", "independent"]:
            result = ref[key]
            for name in ["baseline", "candidate"]:
                branch = result[name]
                overall = branch["overall"]
                cm = np.array(overall["confusion"])
                y, p = np.nonzero(cm)
                self.assertAlmostEqual(overall["macro_f1"], f1_score(y, p, average="macro", sample_weight=cm[y, p]))
                self.assertAlmostEqual(overall["accuracy"], cm.trace()/cm.sum())
                for by in ["cities", "facilities"] + (["months"] if key != "original" else []):
                    np.testing.assert_array_equal(sum(np.array(x["confusion"]) for x in branch[by].values()), cm)
            self.assertEqual(result["candidate"]["cities"]["NYC"], result["baseline"]["cities"]["NYC"])
        lock = rc.load(rc.DOC/"cohort.json")
        self.assertEqual(ref["cohort"], lock["cohort_sha256"])
        self.assertEqual(ref["independent"]["candidate"]["overall"]["rows"], lock["rows"])
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)/"page.html"
            ev.render(ref, out)
            self.assertEqual(out.read_text(encoding="utf-8"),
                             (rc.c.ROOT / "frontend/public/inspection-v2.3.1.html").read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
