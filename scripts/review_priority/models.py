"""Offline four-class probability extraction, before application rules or manual review."""
import argparse
import platform
import re

import joblib
import numpy as np
import pandas as pd
from scipy.sparse import csr_matrix, hstack
from scipy.special import softmax

from .cohort import HOME, c, cm, prepare, sha, check
from calibration import softmax_np
from inspection_evidence import missing_description

ART = c.DL / "artifacts"
MODELS = ("ft", "stack", "compat")
# Mask explicit dispositions in BOTH the 900-character projection and full text.
# Conservative sensitivity analysis. This also catches ambiguous uses such as "failed to clean".
OUTCOME = re.compile(
    r"\b(?:inspection\s+(?:results?|status|outcome)\s*[:=-]?\s*)?"
    r"(?:fail(?:ed|ure)?(?:\s+(?:this\s+)?(?:re[- ]?)?inspection)?|pass(?:ed)?(?:\s+w(?:ith|/)\s+conditions?)?|"
    r"(?:re[- ]?)?inspection\s+(?:required|scheduled|completed)|"
    r"(?:inspection\s+)?score\s*[:=-]?\s*\d+(?:\.\d+)?|grade\s*[:=-]?\s*[abc]|"
    r"closed\s+by\s+(?:the\s+)?(?:department|inspector|health)|ordered\s+(?:closed|to\s+close)|"
    r"(?:license|permit)\s+(?:suspended|revoked)|closure|shut\s*down)\b", re.I)


def texts(frame):
    masked = frame.copy()
    for key in ("violation_text", "raw"):
        masked[key] = frame[key].map(lambda text: OUTCOME.sub(" ", text))
    blocked = np.zeros(len(frame), dtype=bool)
    for version in (frame, masked):
        for column in ("raw", "violation_text"):
            blocked |= version[column].map(missing_description).to_numpy()
    changed = frame[["raw", "violation_text"]].ne(masked[["raw", "violation_text"]]).any(axis=1)
    return masked, blocked, changed.to_numpy()


def verified_artifacts():
    locked = {file: digest for digest, file in
              (line.split() for line in (c.DL / "runtime-models.sha256").read_text().splitlines() if line.strip())}
    locked["pretrained_minilm/pytorch_model.bin"] = "16cc9e54df6e083272378abec2d75dc34d7a48b5276db3ccc050d18de672ac59"
    needed = {name: digest for name, digest in locked.items()
              if "inspection" in name or "pretrained_minilm" in name}
    check({"xgb_inspection.ubj", "xgb_inspection_meta.joblib", "inspection_multimodal_ft.pt"} <= needed.keys(),
          "Incomplete model manifest")
    for name, digest in needed.items():
        if name.endswith("pytorch_model.bin") and not (ART / name).exists():
            continue  # CPU installations may use the verified ONNX model only.
        check(sha(ART / name) == digest, f"Model signature mismatch: {name}")
    return {k: v for k, v in needed.items() if (ART / k).is_file()}


def ft_forward(ft, df, vectors):
    """Use source-specific categories and previous-day history, matching the frozen offline benchmark."""
    import torch
    nums = ((df[cm.ev.NUM].to_numpy() - ft.mean) / ft.scale).astype("float32")
    cats = np.stack([pd.Categorical(df[k].astype(str), categories=ft.enc[k]).codes
                     for k in cm.ev.CAT], 1).astype("int64")
    check(np.isfinite(nums).all() and (cats >= 0).all(), "Non-finite history or unknown category")
    ids = ft.tok.batch_encode(df.violation_text.tolist())
    logits = []
    with torch.inference_mode():
        for i in range(0, len(df), 128):
            k = slice(i, i + 128)
            out = ft.model(torch.as_tensor(nums[k], device=ft.device), torch.as_tensor(cats[k], device=ft.device),
                           ids[k].to(ft.device), sem_emb=torch.as_tensor(vectors[k], device=ft.device))
            logits.append(out["risk_logits"].cpu().numpy())
    return np.vstack(logits), nums, cats


class Scorer:
    def __init__(self):
        self.manifest = verified_artifacts()
        self.model = cm.Predictor()
        self.meta = joblib.load(ART / "xgb_inspection_meta.joblib")
        self.stack = cm.branch.xgb.XGBClassifier(n_jobs=4)
        self.stack.load_model(ART / "xgb_inspection.ubj")
        self.parity_rows = 0

    def predict(self, df):
        from app import _fuse_with_xgb_stack
        check(set(df.columns) == set(cm.INPUTS + ["raw", "route"]), "Unexpected predictor field")
        model, meta = self.model, self.meta
        vec = model.encoder.encode(df.violation_text.tolist()).astype("float16").astype("float32")
        check((np.linalg.norm(vec, axis=1) > .9).all(), "Missing embedding")
        logits, nums, cats = ft_forward(model.ft, df, vec)
        ft = softmax_np(logits, model.ft.temperature)
        # Batch equivalent of app._fuse_with_xgb_stack. No service-side context or rule override.
        text = [" ".join(word for word in s.split() if word.isascii()) for s in df.violation_text]
        non_ascii = ~df.violation_text.map(str.isascii).to_numpy()
        if non_ascii.any():
            vec[non_ascii] = model.encoder.encode([s for i, s in enumerate(text) if non_ascii[i]])
        matrix = hstack([csr_matrix(nums), csr_matrix(cats), meta["tfidf"].transform(text),
                         csr_matrix(meta["sem_svd"].transform(vec))]).tocsr()
        prob = np.clip(self.stack.predict_proba(matrix), 1e-6, 1)
        xgb = softmax_np(np.log(prob), meta["xgb_temperature"])
        alpha = float(meta["alpha_ft"])
        stack = softmax_np(np.log(np.clip(alpha * ft + (1 - alpha) * xgb, 1e-7, 1)), meta["ens_temperature"])
        for i in np.unique(np.linspace(0, len(df)-1, 3, dtype=int)):
            ref = _fuse_with_xgb_stack(dict(ckpt={}, xgb=self.stack, xgb_meta=meta),
                                       logits[i:i+1], model.ft.temperature, nums[i:i+1], cats[i:i+1],
                                       text[i], vec[i])[0]
            check(np.allclose(ref, stack[i], atol=1e-5, rtol=0), "Batch and online fusion disagree")
            self.parity_rows += 1
        compat = ft.copy()
        modern = df.route.eq("XGB_RAW").to_numpy()
        if modern.any():
            frame = df.loc[modern, cm.branch.FEATURES].copy()
            frame["violation_text"] = df.loc[modern, "raw"]
            raw = model.xgb.predict(cm.branch.features(frame), output_margin=True)
            # As in repair_model.predict, the grade-only boost never modifies probability.
            compat[modern] = softmax(raw / model.lock["temperature"], axis=1)
        return {"ft": ft, "stack": stack, "compat": compat}

    def score(self, events, catalog):
        review = events[["event", "day", "city", "entity_id", "facility_category", "risk_level"]].copy()
        review = review.reset_index(drop=True)
        data = catalog.loc[review.event].reset_index(drop=True)
        check(np.array_equal(data.city, review.city) and data.route.isin(["FT_NYC", "FT_HISTORICAL", "XGB_RAW"]).all(),
              "Cohort mismatch")
        masked, blocked, changed = texts(data)
        review["missing"] = blocked
        review["changed"] = changed
        review["route"] = data.route
        for version, subset, keep in (("raw", data, ~blocked), ("masked", masked, changed & ~blocked)):
            scores = self.predict(subset[keep]) if keep.any() else {}
            for name in MODELS:
                cols = [f"{version}_{name}_{i}" for i in range(4)]
                if version == "raw":
                    review[cols] = np.nan
                else:
                    review[cols] = review[[f"raw_{name}_{i}" for i in range(4)]].to_numpy()
                if keep.any():
                    review.loc[keep, cols] = scores[name]
        return review


def run(*, replay_only=False):
    import torch
    from .cohort import cc
    frames, catalog, cohort = prepare(replay_only=replay_only)
    scorer = Scorer()
    meta = dict(protocol=cohort["protocol"], model_sha256=scorer.manifest, compat=cm.policy(),
                alpha=scorer.meta["alpha_ft"], temperature=scorer.meta["ens_temperature"],
                xgb_temperature=scorer.meta["xgb_temperature"], ft_temperature=scorer.model.ft.temperature,
                encoder=scorer.model.encoder.backend, torch=str(torch.__version__), python=platform.python_version(),
                xgboost=cm.branch.xgb.__version__, numpy=np.__version__, pandas=pd.__version__, tables={})
    root = HOME / ("replay" if replay_only else "probabilities")
    root.mkdir(parents=True, exist_ok=True)
    for name, events in frames.items():
        df = scorer.score(events, catalog)
        path = root / f"{name}.csv"
        csv = df.to_csv(index=False, lineterminator="\n", float_format="%.10g").encode()
        if path.exists():
            check(path.read_bytes() == csv, f"Existing scores differ for {name}. Use a clean local output folder.")
        else:
            path.write_bytes(csv)
        meta["tables"][name] = sha(path)
        print(name, len(df), "reserved", df.missing.sum(), "masked", df.changed.sum(), flush=True)
    meta["fusion_parity_rows"] = scorer.parity_rows
    cc.freeze(root / "models.json", meta)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--replay-only", action="store_true")
    run(**vars(parser.parse_args()))
