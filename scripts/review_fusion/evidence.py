"""Recover the verified suffix, keeping the model and original projection unchanged."""
from pathlib import Path
import re

import numpy as np
from scipy.special import softmax

from scripts.review_eval import independent, sources as s
from scripts.review_priority.ranking import require

HOME = s.rc.BASE / "review-fusion-v2.6"
DOC = s.c.ROOT / "docs/review-fusion-v2.6"
PRIVATE = s.c.ROOT / "private-notes/review-fusion-v2.6"
PHASE1 = s.DOC / "history.json"
CODE = re.compile(r"\b\d+-\d+-\d+\b")
OVERLAP = 32


def restore(raw, chicago):
    """Return clean text and the corresponding raw prefix, including codes removed before char 900."""
    if not chicago:
        return raw, raw
    clean = CODE.sub("", raw)
    boundary = 900
    if len(clean) > boundary:
        for m in CODE.finditer(raw):
            if m.start() >= boundary:
                break
            boundary += m.end() - m.start()
        require(CODE.sub("", raw[:boundary]) == clean[:900], "Misaligned raw prefix")
        return clean, raw[:boundary]
    return clean, raw


def redact(text):
    """Preserve offsets in the cleaned original even where a cue straddles a window."""
    return s.models.OUTCOME.sub(lambda match: " " * len(match[0]), text)


def segments(text, offsets, ft_count, budget, ft_budget):
    """Contiguous overlapping slices. Validate both actual tokenizers on each re-cut slice."""
    require(budget > 0 and ft_budget > 0, "Invalid token limits")
    start = 0
    while start < len(text):
        end = min(len(text), start + 12 * budget)
        while True:
            candidate = text[start:end].strip()
            tokens = offsets(candidate)
            if len(tokens) > budget:
                lead = len(text[start:end]) - len(text[start:end].lstrip())
                cut = lead + tokens[budget-1][1]
                end = min(end - 1, start + cut)
            elif ft_count(candidate) > ft_budget:
                end = start + int((end - start) * .85)
            else:
                break
            require(end > start, "Cannot fit text into tokenizer")
        yield start, end
        if end == len(text):
            break
        start = end - min(OVERLAP, (end - start) // 4)


def predict_prefix(scorer, data, indices, prefixes):
    """Apply the existing whole-document specialist to an otherwise identical shortened document."""
    if not indices:
        return np.empty((0, 4))
    branch = s.cm.branch
    frame = data.iloc[indices][branch.FEATURES].copy()
    frame["violation_text"] = [s.models.OUTCOME.sub(" ", p) for p in prefixes]
    logits = scorer.model.xgb.predict(branch.features(frame), output_margin=True)
    return softmax(logits / scorer.model.lock["temperature"], axis=1)


def predict_clips(scorer, data, clips):
    """Frozen FT reads the supplementary sections. Never present a fragment as an entire XGB report."""
    from calibration import softmax_np
    for at in range(0, len(clips), 512):
        batch = clips[at:at+512]
        frame = data.iloc[[row for row, *_ in batch]][s.cm.INPUTS].copy()
        frame["violation_text"] = [text for *_, text in batch]
        vectors = scorer.model.encoder.encode(frame.violation_text.tolist(), batch_size=128)
        require((np.linalg.norm(vectors, axis=1) > .9).all(), "Missing window embedding")
        logits, _, _ = s.models.ft_forward(scorer.model.ft, frame, vectors.astype("float16").astype("float32"))
        yield from softmax_np(logits, scorer.model.ft.temperature)


def compute(scorer, data, missing, truncated, tokenize):
    require(data.index.equals(s.pd.RangeIndex(len(data))) and
            set(data) == set(s.cm.INPUTS + ["route", "raw"]), "Unexpected predictor inputs")
    require(missing.shape == truncated.shape == (len(data),), "Evidence shape mismatch")
    clips, shortened, prefixes = [], [], []
    ft = scorer.model.ft.tok
    budget = scorer.model.encoder.max_length - tokenize.num_special_tokens_to_add(False)

    def offsets(piece):
        return tokenize.encode(piece, add_special_tokens=False).offsets

    rows = np.zeros((len(data), 11), dtype=float)
    rows[:, :8] = np.nan
    for i, record in enumerate(data.itertuples(index=False)):
        if missing[i]:
            continue
        clean, prefix = restore(record.raw, record.city == "CHICAGO")
        if truncated[i] and record.route == "XGB_RAW":
            shortened.append(i)
            prefixes.append(prefix)
        text = redact(clean)
        for number, (a, b) in enumerate(segments(
                text, offsets, lambda part: len(ft.tokenize(part)), budget, ft.max_len)):
            if number and not s.models.missing_description(text[a:b]):
                clips.append((i, a, b, text[a:b]))
                rows[i, 8] += 1
    rows[shortened, :4] = predict_prefix(scorer, data, shortened, prefixes)
    for (i, a, b, _), prob in zip(clips, predict_clips(scorer, data, clips), strict=True):
        if np.isnan(rows[i, 7]) or prob[3] > rows[i, 7]:
            rows[i, 4:8] = prob
            rows[i, 9:] = [a, b]
    require(np.array_equal(np.isfinite(rows[:, 7]), rows[:, 8] > 0), "Missing segment score")
    return rows


def signature():
    locked = s.c.load(independent.LOCK)
    require(independent.verify_plan(locked["excluded"]) == s.c.load(PHASE1)["plan"], "Phase 1 changed")
    return dict(history=s.c.sha(PHASE1), plan=s.c.sha(independent.LOCK), source=s.c.sha(Path(__file__)),
                scores=s.c.load(s.ARCHIVE)["scoring"]["tables"])


def extract():
    """No downloads or new cohort. Write row-aligned numeric evidence inside the ignored raw directory."""
    import torch
    from tokenizers import Tokenizer
    meta = signature()
    frames, catalog, (_, _, counts) = s.load_history()
    independent.verify_plan(counts)
    require(s.models.verified_artifacts() == s.c.load(independent.LOCK)["scoring"], "Different weights")
    scorer = s.models.Scorer()
    spec = s.c.load(s.ARCHIVE)["scoring"]
    require(scorer.model.encoder.backend == spec["encoder"] and str(torch.__version__) == spec["torch"]
            and scorer.model.ft.temperature == spec["ft_temperature"]
            and s.cm.branch.xgb.__version__ == spec["xgboost"], "Different inference runtime")
    tokenizer = Tokenizer.from_file(str(s.models.ART / "pretrained_minilm/tokenizer.json"))
    tokenizer.no_padding()
    tokenizer.no_truncation()
    meta.update(ft_limit=scorer.model.ft.tok.max_len, encoder_limit=scorer.model.encoder.max_length, arrays={})
    HOME.mkdir(parents=True, exist_ok=True)
    for name in s.WINDOWS:
        scores, flags, _ = s.checked_rows(name, frames[name], catalog)
        data = catalog.loc[scores.event].reset_index(drop=True)
        result = compute(scorer, data, flags["missing"], flags["truncated"], tokenizer)
        file = HOME / (name + ".npy")
        if file.exists():
            require(np.array_equal(np.load(file, allow_pickle=False), result, equal_nan=True),
                    "Different evidence, keep previous run intact")
        else:
            with file.open("xb") as stream:
                np.save(stream, result, allow_pickle=False)
        meta["arrays"][name] = s.c.sha(file)
        print(name, "shortened controls", np.isfinite(result[:, 3]).sum(),
              "extra passages", int(result[:, 8].sum()), flush=True)
    s.freeze(HOME / "manifest.json", meta)


def load(name, manifest):
    """A cache cannot silently gain a different order, clipping rule or source."""
    require(name in s.WINDOWS, "Unknown snapshot")
    file = HOME / (name + ".npy")
    frozen = s.history.HOME / "probabilities" / (name + ".csv")
    require(s.c.sha(file) == manifest["arrays"][name] and s.c.sha(frozen) == manifest["scores"][name],
            "Evidence or score file changed")
    rows = np.load(file, allow_pickle=False)
    scores = s.pd.read_csv(frozen, float_precision="round_trip")
    require(rows.shape == (len(scores), 11) and scores.event.is_unique, "Misaligned evidence")
    return scores, rows
