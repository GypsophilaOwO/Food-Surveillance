"""Local-only blinded evidence review. Never embed answers or source keys in the review page."""
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import re
import secrets

from . import sources as s
from .diagnosis import CAUSES, require

RUBRIC = {
    "evidence": {"specific": "有具体观察", "partial": "仅有线索", "unusable": "无法判断"},
    "leak": {"clear": "未见暗示", "suspect": "疑似透露结论", "uncertain": "拿不准"},
    "issue": {"none": "未见明显问题", "missing": "描述缺失", "template": "模板或重复",
              "incomplete": "上下文不完整", "ambiguous": "含义不清"},
}
HIDDEN = re.compile(
    r"https?://\S+|\S+@\S+|\b(?:inspection\s+id|licen[cs]e|permit|phone|tel|fax|case|report)"
    r"\s*(?:number|no\.?)?\s*[#:\-]?\s*\d[\d\- ]*|\b\d{1,4}[/.\-]\d{1,2}[/.\-]\d{2,4}\b"
    r"|(?:\+?1[ -.])?\(?\d{3}\)?[ .-]\d{3}[-. ]\d{4}|\b\d{5,}\b", re.I)


def render(folder, name, data):
    # Untrusted public text is embedded as inert JSON, then rendered with textContent.
    page = Path(__file__).with_name(name + ".html").read_text(encoding="utf-8")
    page = page.replace("{{STYLE}}", Path(__file__).with_name("report.css").read_text(encoding="utf-8"))
    payload = json.dumps(data, ensure_ascii=False, allow_nan=False).replace("<", r"\u003c")
    require(page.count("{{DATA}}") == 1, "Invalid report template")
    folder.mkdir(parents=True, exist_ok=True)
    (folder / (name + ".html")).write_text(page.replace("{{DATA}}", payload), encoding="utf-8")


def make_packet(scores, flags, masked, masks, secret):
    sort_key = lambda i: sha256((secret + scores.event.iat[i]).encode()).hexdigest()
    groups = {int(i): k for k in (*CAUSES, "displaced") for i in masks[k].nonzero()[0]}
    require(groups and len(groups) == sum(masks[k].sum() for k in (*CAUSES, "displaced")),
            "Cases must be distinct")
    targets = scores.iloc[list(groups)]
    eligible = masks["common"] & ~scores.entity_id.isin(targets.entity_id)
    for (city, month), rows in targets.groupby(["city", targets.day.str[:7]]):
        pool = scores.index[eligible & scores.city.eq(city) & scores.day.str.startswith(month)]
        require(len(pool) >= len(rows), "Insufficient matched controls")
        # Separate salts avoid giving the sampled controls earlier display positions.
        order = sorted(pool, key=lambda i: sha256(("sample" + sort_key(i)).encode()).hexdigest())
        groups.update({i: "control" for i in order[:len(rows)]})
    cards, answers = [], {}
    for i in sorted(groups, key=sort_key):
        code = sort_key(i)[:16]
        require(code not in answers, "Duplicated blind code")
        text = "" if flags["missing"][i] else HIDDEN.sub("〔已隐去〕", masked.raw.iat[i])
        cards.append(dict(id=code, text=" ".join(text.split())))
        answers[code] = dict(group=groups[i], event=scores.event.iat[i],
                             flags=[k for k, v in flags.items() if v[i]])
    body = dict(cards=cards, rubric=RUBRIC)
    batch = sha256(s.encoded(body)).hexdigest()
    return dict(batch=batch, **body), dict(batch=batch, answers=answers)


def publish(scores, flags, masked, masks, folder=s.PRIVATE):
    salt = folder / "shuffle.json"
    if not salt.exists():
        s.freeze(salt, dict(secret=secrets.token_hex(32)))
    packet, key = make_packet(scores, flags, masked, masks, s.c.load(salt)["secret"])
    s.freeze(folder / "key.json", key)
    render(folder, "blind", packet)
    print(len(packet["cards"]), "blinded records")


def validate(data, key):
    require(isinstance(data, dict) and set(data) == {"batch", "reviews"}
            and data["batch"] == key["batch"] and isinstance(data["reviews"], list),
            "Review file does not match this batch")
    checked = {}
    for row in data["reviews"]:
        require(isinstance(row, dict) and set(row) == {"id", *RUBRIC}
                and isinstance(row["id"], str) and row["id"] in key["answers"]
                and row["id"] not in checked, "Unexpected or duplicate blind code")
        require(all(isinstance(row[k], str) and row[k] in options for k, options in RUBRIC.items()),
                "Incomplete or invalid rating")
        checked[row["id"]] = row
    require(checked.keys() == key["answers"].keys(), "Review every case before aggregating")
    return checked


def summarize(checked, key):
    def summarize_rows(ids):
        return dict(rows=len(ids), **{k: dict(Counter(checked[i][k] for i in ids)) for k in RUBRIC})

    labels = key["answers"]
    groups = {g: summarize_rows([i for i, item in labels.items() if item["group"] == g])
              for g in (*CAUSES, "displaced", "control")}
    flags = {f: summarize_rows([i for i, item in labels.items() if f in item["flags"]])
             for f in sorted({k for item in labels.values() for k in item["flags"]})}
    return dict(batch=key["batch"], overall=summarize_rows(list(labels)), groups=groups, flags=flags)


def collect(path, folder=s.PRIVATE):
    require(path.is_file() and path.stat().st_size <= 200000, "Expected a small local JSON export")
    key = s.c.load(folder / "key.json")
    checked = validate(s.c.load(path), key)
    report = summarize(checked, key)
    s.freeze(folder / "ratings.json", checked)
    s.freeze(folder / "ratings-summary.json", report)
    print(report["overall"])
    return report
