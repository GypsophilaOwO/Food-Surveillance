"""Chinese evidence checks without production users, model files or network."""
from hashlib import sha256
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "dl_service"))

from inspection_native import (VERSION, DIM, EvidenceHead, annotate, configured_head, features,
                               prefer_original_chinese, probabilities)
from bilingual_mapper import _original_chinese, translate_inspection_text


class Encoder:
    loaded = True
    backend = "cuda_fp16"

    def encode(self, chunks, **kwargs):
        self.seen = chunks
        return np.ones((len(chunks), 384))


def sample():
    return dict(predictedLevel="SAFE", riskScore=12, externalHazardProb=.03, needsHumanReview=False,
                reviewReasons=[], reviewAdvice=dict(ensembleLevel="SAFE", ftLevel="SAFE", treeLevel="SAFE",
                evidenceQuality="PRESENT", truncated=False, adjusted=False,
                highRisk=dict(ftHigh=.02, treeHigh=.04, floor=.22, topics=[])))


class EvidenceTests(unittest.TestCase):
    def test_nested_probability_and_shape(self):
        a = probabilities(np.asarray([[4., 2.], [-5., 1.]]), np.asarray([[1., 0.], [2., 0.]]))
        self.assertEqual(a.shape, (2, 2))
        self.assertTrue((a[:, 0] >= a[:, 1]).all())
        self.assertLess(a[1, 1], .01)
        self.assertGreater(a[0, 1], .90)

    def test_direct_text_and_tail(self):
        encoder = Encoder()
        full = "台面干净，" * 40 + "但肉馅有霉斑"
        x = features([full, "台面干净"], encoder)
        self.assertEqual("".join(encoder.seen[:-1]), full)
        self.assertEqual(x.shape, (2, DIM))
        self.assertGreater((x[0] - x[1]).nnz, 1)

    def test_pinned_weights_and_boundaries(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp)/"test.npz"
            np.savez(path, version=VERSION, weights=np.zeros((2, DIM)), intercepts=np.zeros(2),
                     calibration=np.ones((2, 2)))
            with self.assertRaises(ValueError):
                EvidenceHead.load(path, "wrong")
            digest = sha256(path.read_bytes()).hexdigest()
            head = EvidenceHead.load(path, digest)
            for t in ("", "正常", "English only", "食品"*400):
                self.assertIsNone(head.predict(t, Encoder()))
            self.assertTrue(head.predict("台面整洁", Encoder())["problem"] > 0)
            env = {}
            with patch("inspection_native.os") as isolated:
                isolated.getenv.side_effect = env.get
                self.assertIsNone(configured_head())
                env["FS_CN_HEAD"] = str(path)
                with self.assertRaises(ValueError):
                    configured_head()

    def test_startup_rejects_missing_and_changed_encoder_files(self):
        from inspection_native import verify_encoder
        from types import SimpleNamespace
        with tempfile.TemporaryDirectory() as folder:
            encoder = SimpleNamespace(loaded=True, backend="cuda_fp16", model_dir=folder)
            with self.assertRaisesRegex(RuntimeError, "config.json"):
                verify_encoder(encoder)
            (Path(folder) / "config.json").write_text("{}", encoding="utf8")
            with self.assertRaisesRegex(RuntimeError, "digest mismatch"):
                verify_encoder(encoder)

    def test_no_evidence_no_rewrite(self):
        low = dict(problem=.01, priority=.001)
        clean = "用餐区整洁有序"
        self.assertTrue(prefer_original_chinese(low, clean, sample()))
        self.assertFalse(prefer_original_chinese(None, clean, sample()))
        for tail in ("但台面污渍严重", "地面仍有油垢", "后厨消毒柜坏了", "异味", "超过保质期3天", "不符合要求"):
            self.assertFalse(prefer_original_chinese(low, clean + "，" + tail, sample()))
        for field, value in (("adjusted", True), ("truncated", True), ("ftLevel", "MEDIUM_RISK"),
                             ("treeLevel", "HIGH_HAZARD"), ("evidenceQuality", "UNCERTAIN")):
            r = sample()
            r["reviewAdvice"][field] = value
            self.assertFalse(prefer_original_chinese(low, clean, r))
        for extra in ({"reviewReasons":["HIGH_RISK_TAIL"]}, {"riskScore":55}, {"externalHazardProb":.9}):
            self.assertFalse(prefer_original_chinese(low, clean, {**sample(), **extra}))

    def test_chinese_flag_does_not_change_grade(self):
        prior = sample()
        for p, q in ((.8, .2), (.4, .35)):
            result = annotate(prior, dict(problem=p, priority=q), False)
            self.assertTrue(result["needsHumanReview"])
            self.assertEqual(result["reviewReasons"], ["CN_SEMANTIC_EVIDENCE"])
            self.assertEqual(result["predictedLevel"], prior["predictedLevel"])
            self.assertEqual(result["riskScore"], prior["riskScore"])
        self.assertEqual(prior, sample())
        self.assertFalse(annotate(prior, dict(problem=.79, priority=.34), False)["needsHumanReview"])
        prior.update(needsHumanReview=True, reviewReasons=["TEXT_REVIEW"])
        self.assertEqual(annotate(prior, dict(problem=.9, priority=.4), False)["reviewReasons"],
                         ["TEXT_REVIEW", "CN_SEMANTIC_EVIDENCE"])

    def test_mapping_scope_does_not_leak(self):
        from concurrent.futures import ThreadPoolExecutor
        text = "操作间干净整洁，食材分类存放"
        old = translate_inspection_text(text)
        key = _original_chinese.set(True)
        try:
            self.assertNotEqual(translate_inspection_text(text), old)
            with ThreadPoolExecutor(1) as pool:
                self.assertEqual(pool.submit(translate_inspection_text, text).result(), old)
        finally:
            _original_chinese.reset(key)
        self.assertEqual(translate_inspection_text(text), old)


if __name__ == "__main__":
    unittest.main()
