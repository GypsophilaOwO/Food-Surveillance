"""Offline frozen-checkpoint comparison. Run python -B -m scripts.public_sources.evaluate_inspections."""
import argparse
import json
import platform
from pathlib import Path

import numpy as np
import pandas as pd

from . import inspection_cohort as cohort
from .inspection_cohort import DL, MODEL, OUT, REFERENCE, check, load, sha

CITIES = ["CHICAGO", "NYC"]
NUM = ("baseline_risk_tier prev_inspections prev_high_risk_count prev_avg_risk_score "
       "prev_critical_rate days_since_last").split()
CAT = ["city", "facility_category", "inspection_category"]
REPS, SEED = 2000, 231


def legacy_vectors(full):
    from semantic_encoder import _compute_corpus_signature
    from sklearn.model_selection import StratifiedShuffleSplit
    train, val, test = [full.loc[full.split == s, "violation_text"] for s in ("train", "val", "test")]
    a, b = next(StratifiedShuffleSplit(n_splits=1, test_size=.5, random_state=42).split(
        val, full.loc[val.index, "risk_level"]))
    order = pd.concat([train, val.iloc[a], val.iloc[b], test]).tolist()
    with np.load(DL / "artifacts/emb_inspection.npz", allow_pickle=False) as cached:
        check(cached["signature"].item() == _compute_corpus_signature(order, 96), "Cache order mismatch")
        xs = cached["embeddings"]
    check(xs.shape == (len(full), 384), "Wrong cache size")
    return xs[-len(test):].astype("float32")


class Classifier:
    """Same architecture, preprocessing and uncalibrated argmax as evaluate_inspection_facilities."""
    def __init__(self):
        import torch
        from dl_models import MultimodalFTTransformer, SimpleFoodTokenizer
        self.device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
        ck = torch.load(MODEL, map_location="cpu", weights_only=True)
        check(ck["num_cols"] == NUM and ck["cat_cols"] == CAT, "Feature contract changed")
        self.enc = ck["cat_encoders"]
        self.tok = SimpleFoodTokenizer.from_dict(ck["tokenizer"])
        self.mean, self.scale = ck["scaler_mean"], ck["scaler_scale"]
        self.temperature = float(ck.get("temperature", 1.))
        model = MultimodalFTTransformer(
            num_features=len(NUM), cat_cardinalities=[len(self.enc[c]) for c in CAT],
            vocab_size=len(self.tok.vocab), d_model=128, n_heads=4, n_tab_layers=3,
            max_len=self.tok.max_len, num_classes=4, num_aux_classes=0, num_multilabels=0,
            has_critical_head=True, decoupled_heads=False, semantic_dim=ck["semantic_dim"], dropout=0.)
        model.load_state_dict(ck["model_state"])
        self.model = model.to(self.device).eval()

    def predict(self, frame, vectors, *, confidence=False):
        import torch
        check(len(vectors) == len(frame) and np.isfinite(vectors).all(), "Invalid vectors")
        nums = (frame[NUM].to_numpy() - self.mean) / self.scale
        cats = np.stack([pd.Categorical(frame[c].astype(str), categories=self.enc[c]).codes for c in CAT], 1)
        check(np.isfinite(nums).all() and (cats >= 0).all(), "Invalid inputs or unknown category")
        ids = self.tok.batch_encode(frame.violation_text.tolist())
        labels = []
        scores = []
        with torch.inference_mode():
            for i in range(0, len(frame), 128):
                cut = slice(i, i+128)
                logits = self.model(torch.as_tensor(nums[cut], device=self.device, dtype=torch.float32),
                                    torch.as_tensor(cats[cut], device=self.device, dtype=torch.long),
                                    ids[cut].to(self.device),
                                    sem_emb=torch.as_tensor(vectors[cut], device=self.device,
                                                            dtype=torch.float32))["risk_logits"]
                check(torch.isfinite(logits).all().item(), "Non-finite logits")
                labels.extend(logits.argmax(-1).cpu().tolist())
                if confidence:
                    scores.extend(torch.softmax(logits / self.temperature, -1).amax(-1).cpu().tolist())
        if confidence:
            return np.array(labels), np.array(scores)
        return np.array(labels)


def matrix(d, k=4):
    y = d.risk_level.to_numpy(dtype=int)
    pred = d.predicted.to_numpy(dtype=int)
    check(len(y) and min(y.min(), pred.min()) >= 0 and max(y.max(), pred.max()) < k, "Invalid class")
    return np.bincount(k * y + pred, minlength=k*k).reshape(k, k)


def divide(a, b):
    return np.divide(a, b, out=np.zeros_like(a, dtype=float), where=b != 0)


def values(cm):
    diag = cm.diagonal(axis1=-2, axis2=-1)
    support = cm.sum(-1)
    accuracy = diag.sum(-1) / support.sum(-1)
    f1 = divide(2*diag, support + cm.sum(-2)).mean(-1)
    recall = divide(diag[..., -1], support[..., -1])
    return np.stack([accuracy, f1, recall], -1)


def metrics(frame, k=4):
    if frame.empty:
        return None
    cm = matrix(frame, k)
    acc, f1, recall = values(cm)
    return dict(rows=len(frame), subjects=int(frame.entity_id.nunique()), correct=int(cm.trace()),
                accuracy=float(acc), macro_f1=float(f1), highest_recall=float(recall) if cm[-1].sum() else None,
                highest_count=int(cm[-1].sum()), highest_hits=int(cm[-1, -1]), confusion=cm.tolist())


def groups(frame, column):
    return {str(k): metrics(part) for k, part in frame.groupby(column)}


def describe(frame):
    return dict(overall=metrics(frame), cities=groups(frame, "city"), facilities=groups(frame, "facility_category"),
                no_prior=metrics(frame[frame.prev_inspections.eq(0)]),
                has_prior=metrics(frame[frame.prev_inspections.gt(0)]),
                template=metrics(frame[frame.violation_text.eq(cohort.EMPTY)]),
                non_template=metrics(frame[frame.violation_text.ne(cohort.EMPTY)]),
                subject_equal_accuracy=float(frame.risk_level.eq(frame.predicted).groupby(frame.entity_id).mean().mean()))


def bootstrap_city(frame, rng, reps):
    """Resample clusters, keeping all inspections including same-day ties of each sampled site."""
    site, unique = pd.factorize(frame.entity_id, sort=True)
    cells = np.zeros((len(unique), 16), dtype=np.int32)
    np.add.at(cells, (site, (4 * frame.risk_level + frame.predicted).to_numpy(dtype=int)), 1)
    draws = []
    for i in range(0, reps, 64):
        ids = rng.integers(0, len(unique), (min(64, reps-i), len(unique)))
        draws.append(cells[ids].sum(1))
    return np.concatenate(draws).reshape(-1, 4, 4)


def interval(x):
    return np.quantile(x, [.025, .975], axis=0).T.tolist()


def comparisons(old, new, reps=REPS):
    rng = np.random.default_rng(SEED)
    by_city, totals = {}, []
    primary = []
    for col, df in enumerate((old, new)):
        raw = [df[df.city.eq(city)] for city in CITIES]
        draws = [bootstrap_city(part, rng, reps) for part in raw]
        totals.append(values(sum(draws)))
        primary.append(values(matrix(df)))
        for city, mat in zip(CITIES, draws):
            by_city.setdefault(city, []).append(values(mat))
    weights = np.array([old.city.eq(city).mean() for city in CITIES])
    adjusted = np.average([values(matrix(new[new.city.eq(city)]))[0] for city in CITIES], weights=weights)
    boot_adjusted = sum(w * by_city[c][1][:, 0] for c, w in zip(CITIES, weights))
    boot_old = sum(w * by_city[c][0][:, 0] for c, w in zip(CITIES, weights))
    stats = dict(metric_order=["accuracy", "macro_f1", "highest_recall"], seed=SEED, reps=reps,
                 delta=(primary[1]-primary[0]).tolist(), delta_ci95=interval(totals[1]-totals[0]),
                 old_ci95=interval(totals[0]), new_ci95=interval(totals[1]),
                 old_mix_new_accuracy=float(adjusted), old_mix_new_ci95=interval(boot_adjusted),
                 old_mix_delta=float(adjusted-primary[0][0]), old_mix_delta_ci95=interval(boot_adjusted-boot_old))
    stats["city"] = {c: dict(old_ci95=interval(a), new_ci95=interval(b), delta_ci95=interval(b-a))
                     for c, (a, b) in by_city.items()}
    return stats


def native_chicago(frame):
    chi = frame[frame.city.eq("CHICAGO")].copy()
    chi["risk_level"] = chi.native
    chi["predicted"] = chi.predicted.map({0: 0, 1: 0, 2: 1, 3: 2})
    return metrics(chi, 3)


def review_queue(new, source, output):
    """Local pointers into the screened response files, without business names or descriptions."""
    import csv
    import collections
    from .fetch import MONTHS
    index = collections.defaultdict(list)
    for month in MONTHS:
        for city in ["chi", "nyc"]:
            name = f"{city}_{month}.json"
            for n, row in enumerate(load(source / "raw" / name), 1):
                if city == "chi":
                    key = "CHI_" + row["inspection_id"]
                elif row.get("camis") and row.get("score"):
                    key = "NYC_" + row["camis"] + "_" + row["inspection_date"][:10]
                else:
                    continue
                index[key].append((name, n))
    missed = new[new.risk_level.eq(3) & new.predicted.ne(3)].sort_values(["predicted", "event"])
    with output.open("w", encoding="utf-8-sig", newline="") as f:
        writer = csv.writer(f, lineterminator="\n")
        writer.writerow(["城市", "检查日期", "业态分类", "参考等级", "模型等级", "使用缺失占位句",
                         "第二阶段源文件", "JSON 数组序号（从 1 起）"])
        for r in missed.itertuples():
            pointers = index[r.event]
            check(len({item[0] for item in pointers}) == 1, "Missing or ambiguous review source")
            writer.writerow([r.city, r.day, r.facility_category, r.risk_level, r.predicted,
                             "是" if r.template else "否", pointers[0][0], " / ".join(str(i) for _, i in pointers)])


def evaluate(source, out):
    import torch
    from semantic_encoder import BilingualSemanticEncoder
    full, new, meta = cohort.frozen(source, out, REFERENCE / "cohort.json")
    old = full[full.split.eq("test")].copy()
    model = Classifier()
    vectors = legacy_vectors(full)
    cached = model.predict(old, vectors)
    baseline = load(DL / "artifacts/inspection_metrics.json")["flagship_model"]
    check(matrix(old.assign(predicted=cached)).tolist() == baseline["confusion_matrix"],
          "Original 90.15% confusion matrix could not be reproduced")
    print("Legacy confusion matrix verified. Re-encoding both sets.", flush=True)
    enc = BilingualSemanticEncoder()
    check(enc.loaded, "Missing local encoder")
    if enc.backend == "onnx_int8_cpu":
        encoder = DL / "artifacts/pretrained_minilm/onnx/model_quint8_avx2.onnx"
        check(sha(encoder) == "98a01d88b7de996cdea58c32ca71208c09968d143798814b2ea09d3439dc334f",
              "Unexpected ONNX model")
    for frame in (old, new):
        vec = enc.encode(frame.violation_text.tolist(), show_progress=False).astype("float16").astype("float32")
        check((np.linalg.norm(vec, axis=1) > .9).all(), "Missing semantic features")
        frame["predicted"] = model.predict(frame, vec)
        if frame is old:
            cosine = np.einsum("ij,ij->i", vectors, vec) / (np.linalg.norm(vectors, axis=1)*np.linalg.norm(vec, axis=1))
    results = dict(version=meta["version"], cohort_sha256=meta["cohort_sha256"],
                   runtime=dict(python=platform.python_version(), torch=str(torch.__version__),
                                numpy=np.__version__, pandas=pd.__version__, encoder=enc.backend,
                                device=str(model.device)),
                   legacy=metrics(old.assign(predicted=cached)),
                   recoding=dict(mean_cosine=float(cosine.mean()), min_cosine=float(cosine.min()),
                                 different_predictions=int((cached != old.predicted).sum())),
                   old=describe(old), new=describe(new), comparisons=comparisons(old, new),
                   chicago_original=native_chicago(new), windows=groups(new, new.day.str.slice(0, 7)),
                   checks=dict(same_day=metrics(new[new.same_day]),
                               name_clear=metrics(new[new.name_clear]),
                               non_template_new_text=metrics(new[~new.template & ~new.seen_text]),
                               both_clear=metrics(new[new.name_clear & ~new.template & ~new.seen_text])))
    # Write only local audit rows with pseudonymous keys. No business names, violation text or IDs in reports.
    for label, df in [("old", old), ("new", new)]:
        cols = ["city", "facility_category", "risk_level", "predicted"]
        if label == "new":
            cols += ["day", "same_day", "template", "name_clear", "seen_text", "prev_inspections", "native"]
        export = df[cols].copy()
        export.insert(0, "site_index", pd.factorize(df.entity_id, sort=True)[0]+1)
        export.to_csv(out / (label + "_predictions.csv"), index=False, lineterminator="\n")
    review_queue(new, source, out / "review.csv")
    return results


def render(result, output):
    template = Path(__file__).with_name("comparison.html").read_text(encoding="utf-8")
    data = json.dumps(result, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    output.write_text(template.replace("__COMPARISON_JSON__", data.replace("<", "\\u003c")), encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=cohort.fetch.DEFAULT)
    parser.add_argument("--out", type=Path, default=OUT)
    args = parser.parse_args()
    result = evaluate(args.source, args.out)
    (args.out / "comparison.json").write_text(json.dumps(result, ensure_ascii=False, indent=2,
                                                        allow_nan=False) + "\n", encoding="utf-8")
    render(result, args.out / "comparison.html")
    print(result["runtime"], result["recoding"])
    for group in ["old", "new"]:
        print(group, result[group]["overall"])
    print("Old city mix", result["comparisons"]["old_mix_new_accuracy"])


if __name__ == "__main__":
    main()
