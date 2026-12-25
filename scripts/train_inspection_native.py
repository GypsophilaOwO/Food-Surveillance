"""Fit and calibrate Chinese triage on previously unblinded inspections only."""
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import sys

import numpy as np
from scipy.sparse import vstack
from sklearn.linear_model import LogisticRegression
from threadpoolctl import threadpool_limits

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "dl_service"))
from inspection_native import VERSION, features, normalize

# Paired training illustrations, never reported as inspection observations.
PAIRS = [
    ("餐具使用前已经清洗消毒", "餐具使用前未清洗消毒", "A"),
    ("餐具每次使用前后都清洗和消毒", "餐具清洗后未经消毒就再次使用", "A"),
    ("生食熟食分别置于不同的容器内", "生食熟食放在同一个容器内", "A"),
    ("加工生肉和熟食的刀具分开使用", "加工生肉和熟食使用同一把刀", "A"),
    ("厨房存放的酱油和调料均在保质期内", "厨房存放的酱油和调料均超过保质期", "A"),
    ("后厨未发现变质食材", "后厨发现变质食材正在使用", "A"),
    ("就餐后的残余油料交给有资质的单位处置", "就餐后的残余油料经过过滤再次供客人食用", "A"),
    ("灶台干净，操作间内无虫害痕迹", "灶台干净，但食品上有虫害痕迹", "A"),
    ("定期开展虫害防治，未发现活虫", "定期开展虫害防治，但仍有活虫爬过待售食品", "A"),
    ("操作台干净，工具清洁有序", "操作台干净，但工具上留有污垢", "B"),
    ("进货票据齐全，台账记录完整", "进货票据不齐全，台账记录不完整", "B"),
    ("后厨消毒设施正常运转", "后厨消毒设施停止运转", "B"),
    ("证照和健康证明均在有效期内", "证照齐全，健康证明已过期", "B"),
    ("垃圾桶加盖，地面无积水", "垃圾桶没有盖，地面有积水", "B"),
    ("到期调料登记后已送交销毁，有处置凭证", "到期调料登记后又送回厨房拌菜", "A"),
    ("过期食品已单独隔离封存并退回，未继续销售", "过期食品重新贴标，仍在销售", "A"),
    ("从业人员按规定处理废弃油脂，有回收交接单", "从业人员收集废弃油脂后用于烹调", "A"),
    ("锅底废油统一收集并移交回收企业", "锅底废油统一收集后又加进菜品", "A"),
    ("后厨进行虫害消杀和监测，没有发现蟑螂", "后厨已经消杀，灶台底下发现蟑螂", "B"),
    ("按期消杀后未见鼠迹或鼠粪", "按期消杀后仍见鼠迹和鼠粪", "B"),
    ("食材和调味料均未超过保质期", "食材和调味料均已超过保质期", "A"),
    ("各类酱料的有效期均未到期", "各类酱料的有效期均已届满，还在使用", "A"),
    ("冰柜内生肉和即食食品分别密封分层保存", "冰柜内生肉和即食食品叠放在一起", "A"),
    ("生菜和鲜肉分置于不同容器", "生菜和鲜肉放进同一容器", "A"),
    ("餐具清洗后均经过消毒并放入保洁柜", "餐具清洗后直接放入保洁柜，省略消毒", "A"),
    ("餐饮具清洗消毒有专人负责，全程记录", "餐饮具未按规定洗消就用于供餐", "A"),
    ("砧板干燥清洁，未发现霉斑", "砧板表面有霉斑，正在切熟食", "A"),
    ("后厨的刀具表面干净，无油污", "后厨的刀具表面有残留油污", "B"),
    ("贮存的原料离墙离地，包装完整", "贮存的原料直接放在潮湿的地板上", "B"),
    ("防鼠挡板安装牢固，门窗无破损", "挡鼠板未安装，门窗破损", "B"),
    ("工作人员佩戴口罩，头发完全收入帽内", "工作人员未戴口罩，头发露在帽外", "B"),
    ("商户能提供各批次的购销记录及查验凭证", "商户拿不出购销记录及查验凭证", "B"),
]


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def read(p):
    return json.loads(p.read_text("utf-8"))


def development(folder):
    # Do not load model predictions, audit responses or outcome text as features.
    result = []
    for i in range(2, 7):
        base = folder / f"CN-{i:02d}"
        meta = base / "reference"
        table = read(meta / "sources.json")
        def by_id(p):
            records = [json.loads(line) for line in p.read_text("utf-8").splitlines()]
            keyed = {x["id"]: x for x in records}
            if len(keyed) != len(records):
                raise ValueError("duplicate case")
            return keyed
        obs = by_id(base / "inputs/facts.jsonl")
        origin = by_id(meta / "origins.jsonl")
        labels = by_id(folder / "CN-02-business/assessments.jsonl" if i == 2 else meta / "priority.jsonl")
        if not obs.keys() == origin.keys() == labels.keys():
            raise ValueError("unaligned data")
        for key, row in obs.items():
            src = table[str(origin[key]["source"])]
            target = labels[key]["priority"]
            if target not in ("A", "B", "C", "D") or set(row) != {"text", "id"}:
                raise ValueError("invalid schema")
            result.append((key, normalize(row["text"]), target, src["url"], origin[key].get("unit_fingerprint")))
    return result


def split(data):
    cal = np.array([int(sha256(url.encode()).hexdigest()[:8], 16) % 4 == 0 for _, _, _, url, _ in data])
    for idx in (0, 1, 3, 4):
        fit = {r[idx] for r, use in zip(data, cal) if not use and r[idx]}
        held = {r[idx] for r, use in zip(data, cal) if use and r[idx]}
        if fit & held:
            raise ValueError(f"split overlap at {idx}")
    return cal


def train(data, output, encoder):
    cal = split(data)
    cards = {}
    for name, mask in [("fit", ~cal), ("calibration", cal)]:
        part = [r for r, yes in zip(data, mask) if yes]
        cards[name] = dict(n=len(part), documents=len({r[3] for r in part}),
                           priority=Counter(r[2] for r in part), ids=[r[0] for r in part])
    texts = [r[1] for r in data]
    labels = [r[2] for r in data]
    pairs = list(PAIRS)
    # Repeat a subset with the same real, unrelated positive preamble on
    # both sides. Never draw context from held-out documents.
    context = [r[1] for r, held in zip(data, cal) if not held and r[2] == "D"]
    for prefix, (clean, risk, grade) in zip(context, PAIRS[::2]):
        pairs.append((prefix + "。" + clean, prefix + "。" + risk, grade))
    for clean, risk, grade in pairs:
        for text, level in [(clean, "D"), (risk, grade)]:
            if normalize(text) in texts:
                raise ValueError("duplicate illustration")
            texts.append(normalize(text))
            labels.append(level)
    cal = np.pad(cal, (0, len(texts)-len(data)))
    y = np.asarray(labels)
    problem = y != "D"
    urgent = y == "A"
    x = features(texts, encoder)
    params, intercept, platt = [], [], []
    for target, mask in [(problem, np.ones(len(y), dtype=bool)), (urgent, problem)]:
        fit, held = ~cal & mask, cal & mask
        if min(np.bincount(target[held].astype(int), minlength=2)) < 8:
            raise ValueError("calibration support too small")
        design, response = x[fit], target[fit]
        if target is problem:
            # Pairwise ranking term. Mirroring cancels the class prior of
            # the constructed contrasts, not the prior of real observations.
            diff = x[len(data)+1::2] - x[len(data)::2]
            design = vstack([design, diff, -diff], format="csr")
            response = np.r_[response, np.ones(len(pairs), bool), np.zeros(len(pairs), bool)]
        model = LogisticRegression(C=3, max_iter=500, tol=1e-8).fit(design, response)
        logits = model.decision_function(x[held])
        adjust = LogisticRegression(C=1, max_iter=300, tol=1e-8).fit(logits[:, None], target[held])
        params.append(model.coef_[0])
        intercept.append(model.intercept_[0])
        platt.append([adjust.coef_[0, 0], adjust.intercept_[0]])
    if min(p[0] for p in platt) <= 0:
        raise ValueError("calibration failed")
    output.mkdir(exist_ok=True, parents=True)
    dest = output / "native.npz"
    with dest.open("xb") as f:
        np.savez_compressed(f, version=VERSION, weights=params, intercepts=intercept, calibration=platt)
    info = dict(version=VERSION, weights=digest(dest), platt=platt, examples=2*len(pairs), split=cards,
                history=sha256(json.dumps(data, ensure_ascii=False).encode()).hexdigest())
    with (output / "training.json").open("x", encoding="utf8") as f:
        json.dump(info, f, ensure_ascii=False, indent=2)
    for k, s in cards.items():
        print(k, s["n"], s["documents"], s["priority"])
    print("weight digest", info["weights"], "calibration", platt)


if __name__ == "__main__":
    from semantic_encoder import get_semantic_encoder
    import argparse
    p = argparse.ArgumentParser()
    p.add_argument("--history", type=Path, default=ROOT / "private-notes/cn-eval-v2.6x")
    p.add_argument("--output", type=Path, required=True)
    args = p.parse_args()
    with threadpool_limits(limits=1):
        train(development(args.history), args.output, get_semantic_encoder())
