"""Optional Chinese evidence classifier. No English input or original grade features.

The two targets are presence of a problem and priority conditional on a
problem. Neither represents the four-class model's confidence or food safety.
"""
from __future__ import annotations

from dataclasses import dataclass
from hashlib import sha256
from pathlib import Path
import re
import os
import unicodedata

import numpy as np
from scipy.sparse import hstack
from scipy.special import expit
from sklearn.feature_extraction.text import HashingVectorizer

VERSION = "cn-evidence-v1"
WIDTH = 16384
DIM = WIDTH + 384
MAX_CHARS = 600
CHUNK = 64
_HAN = re.compile(r"[\u3400-\u9fff]")
_VECTORIZER = HashingVectorizer(analyzer="char", ngram_range=(1, 4), n_features=WIDTH,
                                binary=False, lowercase=False, alternate_sign=True)


def normalize(text):
    text = unicodedata.normalize("NFKC", text or "").strip()
    # Retain punctuation and order. Numbers are facts, not row identifiers.
    return re.sub(r"\s+", " ", text)


def features(texts, encoder):
    """Encode every chunk, including sentence ends past MiniLM's token window."""
    if not encoder or not encoder.loaded or encoder.backend != "cuda_fp16":
        raise RuntimeError("Chinese evidence requires the validated CUDA encoder")
    chunks, offsets = [], []
    for text in texts:
        if not text or len(text) > MAX_CHARS:
            raise ValueError("invalid length")
        offsets.append(len(chunks))
        chunks.extend(text[i:i+CHUNK] for i in range(0, len(text), CHUNK))
    embeddings = encoder.encode(chunks, batch_size=32, deduplicate=False)
    if embeddings.shape != (len(chunks), 384) or not np.isfinite(embeddings).all():
        raise ValueError("invalid embeddings")
    vectors = np.add.reduceat(embeddings.astype(float), offsets, axis=0)
    norms = np.linalg.norm(vectors, axis=1, keepdims=True)
    if (norms < 1e-6).any():
        raise ValueError("empty embeddings")
    return hstack([vectors / norms, _VECTORIZER.transform(texts)], format="csr")


def probabilities(logits, calibration):
    """Platt scaling for two nested events. P(priority) <= P(problem)."""
    p = expit(logits * calibration[:, 0] + calibration[:, 1])
    return np.column_stack((p[:, 0], p[:, 0] * p[:, 1]))


@dataclass(frozen=True)
class EvidenceHead:
    weights: np.ndarray
    intercepts: np.ndarray
    calibration: np.ndarray
    digest: str

    @classmethod
    def load(cls, path, expected):
        from io import BytesIO
        blob = Path(path).read_bytes()
        if not expected or sha256(blob).hexdigest() != expected:
            raise ValueError("Chinese evidence weights do not match their pin")
        with np.load(BytesIO(blob), allow_pickle=False) as data:
            if str(data["version"].item()) != VERSION:
                raise ValueError("Chinese evidence version mismatch")
            arrays = [data[k] for k in ("weights", "intercepts", "calibration")]
        for a, shape in zip(arrays, ((2, DIM), (2,), (2, 2))):
            if a.shape != shape or a.dtype.kind != "f" or not np.isfinite(a).all() or np.abs(a).max() > 100:
                raise ValueError("invalid Chinese evidence parameters")
            a.flags.writeable = False
        if np.any(arrays[-1][:, 0] <= 0):
            raise ValueError("non-monotonic calibration")
        return cls(*arrays, expected)

    def predict(self, text, encoder):
        raw = normalize(text)
        if not 4 <= len(raw) <= MAX_CHARS or len(_HAN.findall(raw)) < 4:
            return None
        matrix = features([raw], encoder)
        logits = matrix @ self.weights.T + self.intercepts
        problem, priority = probabilities(logits, self.calibration)[0]
        return dict(version=VERSION, digest=self.digest, problem=round(float(problem), 6),
                    priority=round(float(priority), 6))


def configured_head():
    # No auto-discovery of experiment artifacts in builds or the public stack.
    path, pin = os.getenv("FS_CN_HEAD"), os.getenv("FS_CN_HEAD_SHA256")
    if not path and not pin:
        return None
    if not path or not pin:
        raise ValueError("Chinese evidence requires a file and a digest")
    return EvidenceHead.load(path, pin)


def verify_encoder(encoder):
    """A CUDA classifier can coexist with a CPU text encoder. Reject that combination here."""
    directory = Path(encoder.model_dir)
    pins = Path(__file__).with_name("cn-encoder.sha256").read_text(encoding="ascii").splitlines()
    required = {"config.json", "pytorch_model.bin", "tokenizer.json"}
    for line in pins:
        expected, name = line.split()
        if name not in required:
            raise ValueError("Unexpected Chinese encoder file")
        required.remove(name)
        path = directory / name
        if not path.is_file():
            raise RuntimeError(f"Chinese evidence requires pretrained_minilm/{name}")
        digest = sha256()
        with path.open("rb") as stream:
            for block in iter(lambda: stream.read(1024 * 1024), b""):
                digest.update(block)
        if digest.hexdigest() != expected:
            raise RuntimeError(f"Chinese encoder digest mismatch for {name}")
    if required or not encoder.loaded or encoder.backend != "cuda_fp16":
        raise RuntimeError("Chinese evidence requires the validated CUDA encoder")


_LOW = ("SAFE", "LOW_RISK")
_CONFLICT = re.compile(
    r"未|不|没|无|但|却|仍|疑|异|缺|混|脏|损|坏|差|故障|过期|超期|超标|变质|腐|霉|污|"
    r"回收|剩余|再次|重复|苍蝇|鼠迹|蟑|积水|裸|敞|生锈|脱落|油垢|整改|建议|要求|待核|曾|[0-9a-zA-Z]"
)


def prefer_original_chinese(signal, text, scored):
    """Remove dictionary additions only on corroborated positive observations.

    Veto on mixed facts, uncertainty, elevated votes, protection rules or high
    tails. A new pass still goes through every normal model and policy check.
    """
    if not signal or signal["problem"] > .05 or _CONFLICT.search(normalize(text)):
        return False
    a = scored["reviewAdvice"]
    risk = a.get("highRisk")
    return bool(risk and not risk["topics"] and not a["adjusted"] and not a["truncated"]
                and a["evidenceQuality"] == "PRESENT" and max(risk["treeHigh"], risk["ftHigh"]) < risk["floor"]
                and a["ftLevel"] in _LOW and a["treeLevel"] in _LOW and scored["predictedLevel"] in _LOW
                and scored["riskScore"] < 55 and scored["externalHazardProb"] < .72
                and set(scored["reviewReasons"]) <= {"MODEL_DISAGREEMENT", "LOW_CONFIDENCE",
                                                       "HIGH_ENTROPY", "CLOSE_GRADES"})


def annotate(scored, signal, original_chinese):
    if not signal or not scored.get("reviewAdvice", {}).get("highRisk"):
        return scored
    a = scored["reviewAdvice"]
    native = {**signal, "originalChinese": original_chinese}
    reasons = list(scored["reviewReasons"])
    if (a["ensembleLevel"] in _LOW and scored["predictedLevel"] in _LOW
            and (signal["problem"] >= .80 or signal["priority"] >= .35)):
        reasons.append("CN_SEMANTIC_EVIDENCE")
    return {**scored, "reviewAdvice": {**a, "chinese": native},
            "reviewReasons": list(dict.fromkeys(reasons)),
            "needsHumanReview": bool(scored["needsHumanReview"] or reasons)}
