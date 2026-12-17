"""Offline evidence for the v2.3.1 public data screen. No DB or model writes.

Run after fetch with python -B -m scripts.public_sources.screen.
Only aggregate findings and provenance are included in the report.
"""
import argparse
import collections
import csv
import hashlib
import json
import math
import re
import unicodedata
import warnings
from itertools import chain
from pathlib import Path

import openpyxl
import pandas as pd
from bs4 import BeautifulSoup

from . import fetch

Counter = collections.Counter
ROOT = Path(__file__).resolve().parents[2]


def require(condition, error):
    if not condition:
        raise ValueError(error)


def clean(value):
    if value is None:
        return ""
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return re.sub(r"\s+", "", str(value))


def present(value):
    return clean(value) not in ("", "/", "／", "-", "—", "--", "无", "不详", "不适用")


def norm(value):
    return " ".join(unicodedata.normalize("NFKC", str(value or "")).casefold().split())


def filled(records, keys):
    return {k: sum(present(r.get(k)) for r in records) for k in keys}


def counts(values):
    return dict(sorted(Counter(values).items()))


def tables(path, expand=False):
    """Read single-sheet notices. Only explicitly merged cells may carry a sample ID."""
    if path.suffix == ".xls":
        import xlrd
        with xlrd.open_workbook(str(path), on_demand=True) as wb:
            require(wb.nsheets == 1, path.name)
            rows = [list(row) for row in wb.sheet_by_index(0).get_rows()]
            rows = [[cell.value for cell in row] for row in rows]
    else:
        with warnings.catch_warnings():
            warnings.filterwarnings("ignore", message="Print area cannot be set.*", category=UserWarning)
            wb = openpyxl.load_workbook(path, read_only=not expand, data_only=True, keep_links=False)
        try:
            require(len(wb.worksheets) == 1, path.name)
            ws = wb.active
            rows = [list(r) for r in ws.values]
            if expand:
                for area in ws.merged_cells.ranges:
                    if area.min_col == area.max_col and area.min_row >= 4:
                        col = area.min_col - 1
                        for i in range(area.min_row, area.max_row):
                            rows[i][col] = rows[area.min_row - 1][col]
        finally:
            wb.close()
    header = [i for i, row in enumerate(rows) if clean(row[0]) == "序号"]
    require(len(header) == 1, f"Unexpected header in {path.name}")
    start = header[0]
    keys = list(map(clean, rows[start]))
    require(all(keys.count(k) == 1 for k in keys if k not in ("", "备注")), path.name)
    result = []
    for index, row in enumerate(rows[start + 1:], start + 2):
        if "".join(map(clean, row)) in ("", "注：排名不分先后"):
            continue
        require(clean(row[0]).isdigit(), f"{path.name} row {index}: unexpected continuation")
        result.append(dict(zip(keys, map(clean, row)), row_number=index))
    require(result, f"No rows in {path.name}")
    return result


def notice_text(raw, key):
    soup = BeautifulSoup((raw / (key + ".html")).read_text(encoding="utf-8"), "html.parser")
    return clean(soup.get_text("", strip=True))


def shenzhen(raw):
    """Keep item failure, lot result and inspection outcome separate."""
    result, id_sets, businesses = {}, [], []
    for key in ("sz10", "sz11"):
        records = tables(raw / (key + "_01.xlsx"))
        text = notice_text(raw, key)
        declared = int(re.search(r"本次公布的抽检信息共(\d+)批次", text)[1])
        require(all(r["检验结果"] == "合格" or r["检验结果"].startswith("不合格：")
                    for r in records), f"Unknown result in {key}")
        failed = [r for r in records if r["检验结果"].startswith("不合格")]
        categories = counts(r["食品分类"] for r in failed)
        listed = {k: int(n) for k, n in re.findall(r"(?:其中，|；)([^。；，]+?)检出不合格样品(\d+)批次", text)}
        differences = {cat: categories.get(cat, 0) - listed.get(cat, 0)
                       for cat in sorted(set(listed) | set(categories))
                       if listed.get(cat, 0) != categories.get(cat, 0)}
        catering = [r for r in records if r["食品分类"] == "餐饮食品"]
        bad = [r for r in failed if r["食品分类"] == "餐饮食品"]
        crockery = [r for r in bad if re.fullmatch(r"(?:大|小|密胺|椭圆)?(?:碗|碟)", r["样品名称"])]
        ids = {r["抽样单号"] for r in records if present(r["抽样单号"])}
        id_sets.append(ids)
        businesses.append({r["受检单位名称"] for r in records if present(r["受检单位名称"])})
        result[key] = dict(rows=len(records), declared=declared, distinct_ids=len(ids),
                           qualified=len(records)-len(failed), failed=len(failed), failed_by_category=categories,
                           notice_listed=sum(listed.values()), attachment_minus_notice=differences,
                           discrepancy_rows=[r["row_number"] for r in failed if r["食品分类"] in differences],
                           catering=len(catering), catering_failed=len(bad), bowl_plate_failed=len(crockery),
                           filled=filled(records, ["抽样单号", "受检单位名称", "样品名称", "批号/生产日期/购进日期",
                                                   "食品分类", "检验结果", "标称生产单位名称"]))
    result["shared_ids"] = len(id_sets[0] & id_sets[1])
    result["shared_unit_names"] = len(businesses[0] & businesses[1])
    return result


def shanghai(raw, manifest):
    passed, failed = [], []
    for name, meta in sorted(manifest.items()):
        if not name.startswith("sh31_"):
            continue
        rows = tables(raw / name)
        label = re.search(r"（(不?合格)）", meta["label"])[1]
        require(("不合格项目║检验结果║标准值" in rows[0]) == (label == "不合格"), name)
        (failed if label == "不合格" else passed).extend(rows)
    text = notice_text(raw, "sh31")
    declared = re.search(r"共计(\d+)批次，其中合格(\d+)批次，不合格(\d+)批次", text)
    records = passed + failed
    fields = ["被抽样单位名称", "食品名称", "规格型号", "生产日期/批号", "分类"]
    keys = [tuple(r[k] for k in fields) for r in records]
    parts = [r["不合格项目║检验结果║标准值"].split("║") for r in failed]
    return dict(rows=len(records), qualified=len(passed), failed=len(failed),
                declared=list(map(int, declared.groups())), complete_failure_triples=sum(
                    len(items) == 3 and all(map(present, items)) for items in parts),
                filled=filled(records, fields + ["抽样编号"]), weak_key_extra=len(keys)-len(set(keys)),
                classes_with_both=sorted({r["分类"] for r in passed} & {r["分类"] for r in failed}))


def national(raw, manifest):
    records = list(chain.from_iterable(tables(raw / name, expand=True) for name in sorted(manifest)
                                       if name.startswith("samr_")))
    keys = [r["抽样编号"] for r in records]
    require(all(map(present, keys)), "Unresolved sample ID")
    pairs = {(r["抽样编号"], r["不合格项目"]) for r in records}
    text = notice_text(raw, "samr")
    declared = re.search(r"监督抽检(\d+)批次样品，检出(\d+)批次样品不合格", text)
    return dict(declared_total=int(declared[1]), declared_failed=int(declared[2]), rows=len(records),
                distinct_failed_ids=len(set(keys)), distinct_item_pairs=len(pairs),
                multi_item_ids=sum(n > 1 for n in Counter(keys).values()),
                filled=filled(records, ["样品名称", "抽样编号", "生产日期", "不合格项目", "检验值", "标准值"]),
                complete_triples=sum(all(present(r[k]) for k in ["不合格项目", "检验值", "标准值"])
                                     for r in records))


def anhui(raw):
    outputs, history = {}, []
    header = "企业名称 许可证编号 企业类别 检查类别 检查结果 检查机关 检查人员 检查日期".split()
    for key in fetch.LOCAL_CHECKS:
        doc = BeautifulSoup((raw / (key + ".html")).read_text(encoding="utf-8"), "html.parser")
        tab = next(t for t in doc.select("table") if "许可证编号" in t.get_text("", strip=True))
        grid = [[clean(c.get_text("", strip=True)) for c in tr.select("th,td")] for tr in tab.select("tr")]
        require(grid[0] == header and all(len(x) == 8 for x in grid[1:]), key)
        rows = grid[1:]
        require(all(r[7].startswith("2026-" + key[-2:]) for r in rows), f"Month mismatch {key}")
        ids = [r[1] for r in rows if present(r[1]) and "*" not in r[1]]
        tuples = [(r[1], r[7], r[3]) for r in rows if present(r[1]) and "*" not in r[1]]
        outputs[key] = dict(rows=len(rows), results=counts(r[4] for r in rows),
                            categories=counts(r[2] for r in rows), check_types=counts(r[3] for r in rows),
                            masked=sum("*" in r[1] for r in rows), usable_id_rows=len(ids),
                            distinct_unmasked=len(set(ids)), key_extra=len(tuples)-len(set(tuples)))
        if key.startswith("sc"):
            history.append(set(ids))
    outputs["shucheng_ids_in_multiple_months"] = sum(n > 1 for n in Counter(chain(*history)).values())
    return outputs


def read(raw, key):
    return json.loads((raw / (key + ".json")).read_bytes())


def us_data(raw, city):
    windows = {}
    rows = []
    for month in fetch.MONTHS:
        part = read(raw, city + "_" + month)
        require(all(r["inspection_date"][:7] == month for r in part), f"Window mismatch: {city} {month}")
        windows[month] = len(part)
        rows.extend(part)
    return pd.DataFrame(rows).fillna(""), windows


def history_match(events, old):
    # Link subjects only. The old table dropped event dates and IDs.
    previous = old.groupby("entity_id").split.first()
    require(previous.isin(["train", "val", "test"]).all(), "Unexpected historical split")
    matched = events.entity.map(previous).fillna("unseen")
    novel = events.loc[matched.eq("unseen")]
    dates = novel.groupby("entity").inspection_date.nunique()
    tied = novel.duplicated(["entity", "inspection_date"], keep=False)
    return dict(subjects=int(events.entity.nunique()), overlap_rows=counts(matched),
                overlap_subjects=int(events.loc[matched.ne("unseen"), "entity"].nunique()),
                unseen_subjects=len(dates), unseen_multi_date_subjects=int(dates.gt(1).sum()),
                unseen_same_day_rows=int(tied.sum()))


def nyc(raw, old):
    frame, windows = us_data(raw, "nyc")
    key = ["camis", "inspection_date"]
    use = frame.loc[frame.score.ne("") & frame.camis.ne("")].copy()
    use["score"] = pd.to_numeric(use.score)
    events = use.groupby(key).agg(types=("inspection_type", "nunique"), scores=("score", "nunique"),
                                  lines=("score", "size")).reset_index()
    events["entity"] = "NYC_" + events.camis
    return dict(rows=len(frame), months=windows, no_score=int(frame.score.eq("").sum()),
                no_score_actions=counts(frame.loc[frame.score.eq(""), "action"]),
                no_id=int(frame.camis.eq("").sum()), scored_with_id=len(use),
                critical_flags=counts(frame.critical_flag), retrieval_dates=counts(frame.record_date.str[:10]),
                subject_days=len(events), multiline_days=int(events.lines.gt(1).sum()),
                multi_type_days=int(events.types.gt(1).sum()), differing_scores=int(events.scores.gt(1).sum()),
                subject_day_types=len(use.drop_duplicates(key + ["inspection_type"])),
                **history_match(events, old))


def chicago(raw, old):
    frame, windows = us_data(raw, "chi")
    outcome = frame.results.isin(["Pass", "Pass w/ Conditions", "Fail"])
    license_id = pd.to_numeric(frame.license_, errors="coerce")
    valid = license_id.gt(0) & license_id.mod(1).eq(0)
    use = frame.loc[outcome & valid].copy()
    use["entity"] = "CHI_" + license_id[use.index].astype(int).astype(str) + ".0"
    grouped = use.groupby(["entity", "inspection_date"])
    sizes = grouped.size()
    empty = use.violations.str.strip().eq("")
    return dict(rows=len(frame), months=windows, distinct_events=int(frame.inspection_id.nunique()),
                missing_inspection_id=int(frame.inspection_id.eq("").sum()), outcomes=counts(frame.results),
                invalid_license=int((~valid).sum()), skipped_by_result=int((~outcome).sum()),
                invalid_license_in_scope=int((outcome & ~valid).sum()), usable_rows=len(use),
                same_day_groups=int(sizes.gt(1).sum()), same_day_extras=len(use)-len(sizes),
                same_day_different_results=int(grouped.results.nunique().gt(1).sum()),
                missing_description=counts(use.results[empty]),
                over_900=int(use.violations.str.len().gt(900).sum()), **history_match(use, old))


def recalls(raw):
    records, windows = [], {}
    for window in fetch.FDA_WINDOWS:
        result = read(raw, "fda_" + window[:6])
        rows = result["results"]
        require(all(window[:8] <= r["report_date"] <= window[-8:] for r in rows), window)
        windows[window] = len(rows)
        records.extend(rows)
    freq = Counter(r["event_id"] for r in records)
    return dict(rows=len(records), windows=windows, events=len(freq), multi_line_events=sum(
                    n > 1 for n in freq.values()), largest_event=max(freq.values()),
                distinct_recall_numbers=len({r["recall_number"] for r in records}),
                status=counts(r["status"] for r in records), classifications=counts(
                    r["classification"] for r in records), filled=filled(records, [
                        "event_id", "recall_number", "reason_for_recall", "code_info", "report_date",
                        "recall_initiation_date", "product_description", "termination_date"]),
                structured_lot=sum("lot_number" in r for r in records))


def nutrition(raw):
    categories = {}
    rows = []
    for code, name in fetch.CATEGORIES.items():
        response = read(raw, f"nutri_{code}")
        part = response["list"]
        require(str(response["currentPage"]) == "1" and part and all(len(r) == 36 for r in part), name)
        rows.extend(part)
        categories[name] = len(part)
    units = {"energy_kJ": (7, "kJ"), "protein_g": (8, "g"), "fat_g": (9, "g"),
             "sodium_mg": (24, "mg"), "saturated_pct": (32, "%")}
    return dict(rows=len(rows), categories=categories, distinct_ids=len({r[0] for r in rows}),
                numeric_with_units={k: sum(bool(re.fullmatch(r"\d+(?:\.\d+)?" + unit, clean(r[i])))
                                           for r in rows) for k, (i, unit) in units.items()})


def recipes(raw, existing):
    rows = []
    for start in fetch.RECIPE_OFFSETS:
        block = read(raw, f"recipe_{start}")["rows"]
        require([r["row_idx"] for r in block] == list(range(start, start+100)), f"Recipe block {start}")
        require(not any(r["truncated_cells"] for r in block), "Recipe fields truncated")
        rows.extend(r["row"] for r in block)
    cleaned = [re.sub(r"[\U00010000-\U0010ffff]+|#\S+", "", r["name"]) for r in rows]
    names = [norm(t).strip(" -|·•")[:64] for t in cleaned]
    lines = [[norm(s) for s in r["recipeIngredient"] or [] if norm(s)] for r in rows]
    # Only an explicit numeric mass is counted. Volume, spoons and counts require conversion.
    grams = re.compile(r"\d+(?:\.\d+)?\s*(?:千克|公斤|克|kg|g)(?![a-z])")
    phrases = re.compile(r"适量|少许|随意|若干|酌量|少量")
    return dict(rows=len(rows), offsets=fetch.RECIPE_OFFSETS,
                with_ingredients=sum(bool(x) for x in lines),
                with_steps=sum(bool(r["recipeInstructions"]) for r in rows),
                distinct_clean_titles=len(set(names)), title_in_old=sum(t in existing for t in names),
                nonblank_lines=sum(map(len, lines)),
                numeric_mass_lines=sum(bool(grams.search(t)) for t in chain(*lines)),
                all_lines_numeric_mass=sum(bool(x) and all(grams.search(t) for t in x) for x in lines),
                vague_quantity=sum(any(phrases.search(t) for t in x) for x in lines),
                over_12_nonblank_lines=sum(len(x) > 12 for x in lines))


def valid_range(value, high):
    try:
        number = float(value)
        return math.isfinite(number) and 0 <= number <= high
    except (TypeError, ValueError):
        return False


def off_eligible(r):
    """Approximate CSV ingest requirements using the analogous API fields."""
    name = (r.get("product_name") or "").strip()
    text = (r.get("ingredients_text") or "").strip()
    if len(name) < 2 or not 12 <= len(text) <= 1200:
        return False
    if any(sum(c.isascii() for c in value) / len(value) < .9 for value in [name, text]):
        return False
    limits = {"energy-kcal": 950, "fat": 100, "saturated-fat": 100, "sugars": 100,
              "proteins": 100, "sodium": 40}
    return (r.get("nutriscore_grade") in list("abcde") and str(r.get("nova_group")) in list("1234")
            and valid_range(r.get("additives_n"), 30)
            and all(valid_range((r.get("nutriments") or {}).get(key + "_100g"), high)
                    for key, high in limits.items()))


def off(raw, previous):
    summaries, samples = {}, []
    review = []
    for group in fetch.OFF_QUERIES:
        products = read(raw, "off_" + group)["products"]
        require(len(products) == 100 and all("en:united-states" in r.get("countries_tags", [])
                                             for r in products), f"OFF sample mismatch: {group}")
        codes = {r["code"] for r in products if present(r.get("code"))}
        samples.append(codes)
        peanuts = [r for r in products if "en:peanuts" in r.get("allergens_tags", [])]
        if group == "peanut":
            require(len(peanuts) == len(products), "OFF tag filter mismatch")
        pair_hits = 0
        for pos, r in enumerate(products, 1):
            if not present(r.get("ingredients_text")):
                continue
            pair = (norm(r.get("product_name")), norm(r["ingredients_text"][:600]))
            matches = previous.get(pair, [])
            pair_hits += bool(matches)
            tags = r.get("allergens_tags") or []
            if (group == "peanut" and "en:nuts" not in tags and len(matches) == 1
                    and matches[0][1:] == ("1", "1")):
                # A candidate for review, never an automatic relabel. No barcode in the old CSV.
                review.append((matches[0][0], pos, int("en:nuts" in (r.get("traces_tags") or []))))
        summaries[group] = dict(rows=len(products), distinct_codes=len(codes), peanut_tags=len(peanuts),
                                no_nuts_tag_among_peanut=sum("en:nuts" not in r["allergens_tags"] for r in peanuts),
                                traces_only_nuts_among_peanut=sum("en:nuts" not in r["allergens_tags"]
                                    and "en:nuts" in (r.get("traces_tags") or []) for r in peanuts),
                                no_allergen_tags=sum(not r.get("allergens_tags") for r in products),
                                eligible_approx=sum(map(off_eligible, products)),
                                name_ingredient_in_old=pair_hits,
                                filled=filled(products, ["code", "last_modified_t", "ingredients_text", "nova_group"]))
    summaries["shared_codes"] = len(samples[0] & samples[1])
    summaries["peanut_review_links"] = len(review)
    summaries["peanut_review_distinct_old_rows"] = len({entry[0] for entry in review})
    summaries["peanut_review_with_nuts_trace"] = sum(entry[2] for entry in review)
    return summaries, review


def old_data(directory):
    files = ["chinese_food_clean.csv", "off_food_clean.csv", "inspection_unified_clean.csv"]
    hashes = {}
    for f in files:
        with (directory / f).open("rb") as src:
            hashes[f] = hashlib.file_digest(src, "sha256").hexdigest()
    with (directory / files[0]).open(encoding="utf-8-sig", newline="") as src:
        cn = {norm(r["product_name"]) for r in csv.DictReader(src)}
    pairs = collections.defaultdict(list)
    with (directory / files[1]).open(encoding="utf-8-sig", newline="") as src:
        for pos, r in enumerate(csv.DictReader(src), 2):
            prefix = r["product_name"] + " | " + r["category_group"] + " | "
            if r["text"].startswith(prefix):
                ingredient = r["text"][len(prefix):].partition(" | additives: ")[0]
                pairs[norm(r["product_name"]), norm(ingredient)].append(
                    (pos, r["allergen_peanuts"], r["allergen_nuts"]))
    old = pd.read_csv(directory / files[2], usecols=["entity_id", "split"])
    require(old.groupby("entity_id").split.nunique().max() == 1, "Historical entity split overlap")
    return hashes, cn, pairs, old


def screen(folder, directory):
    cache = fetch.Snapshot(folder, offline=True)
    fetch.collect(cache)
    hashes, cn, pairs, old = old_data(directory)
    off_result, review = off(cache.raw, pairs)
    report = dict(version="2.3.1-screen.1", input_sha256=hashes, response_count=len(cache.files),
                  manifest_sha256=fetch.digest(cache.index.read_bytes()),
                  shenzhen=shenzhen(cache.raw), shanghai=shanghai(cache.raw, cache.files),
                  samr=national(cache.raw, cache.files), anhui=anhui(cache.raw),
                  nyc=nyc(cache.raw, old), chicago=chicago(cache.raw, old),
                  fda=recalls(cache.raw), nutrition=nutrition(cache.raw),
                  recipes=recipes(cache.raw, cn), off=off_result)
    with (folder / "off_review.csv").open("w", encoding="utf-8-sig", newline="") as f:
        writer = csv.writer(f, lineterminator="\n")
        writer.writerow(["旧 OFF 文件记录编号（表头为 1）", "本次花生样本序号（从 1 起）", "坚果痕量提示"])
        writer.writerows(sorted(review))
    return report


def check_reference(folder, report):
    reference = ROOT / "docs" / "public-sources-v2.3.1"
    archive = json.loads((reference / "manifest.json").read_bytes())
    current = json.loads((folder / "manifest.json").read_bytes())
    # Refreshing a response changes its download time even if its contents are unchanged.
    changed = sorted(k for k in set(current) | set(archive)
                     if current.get(k, {}).get("sha256") != archive.get(k, {}).get("sha256"))
    require(not changed, f"Different source snapshot: {changed}")
    original = json.loads((reference / "screen.json").read_bytes())
    different = sorted(k for k in set(report) | set(original)
                       if k != "manifest_sha256" and report.get(k) != original.get(k))
    require(not different, f"Different aggregate results or baseline: {different}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=fetch.DEFAULT)
    parser.add_argument("--data-dir", type=Path, default=ROOT / "dl_service" / "data")
    parser.add_argument("--check-reference", action="store_true",
                        help="Check all raw hashes, old CSV hashes and results against the archived run.")
    args = parser.parse_args()
    result = screen(args.out, args.data_dir)
    output = args.out / "screen.json"
    output.write_text(json.dumps(result, indent=2, ensure_ascii=False, allow_nan=False) + "\n", encoding="utf-8")
    if args.check_reference:
        check_reference(args.out, result)
        print("All raw hashes, input hashes and aggregate results match the archived screen.")
    print(f"Checked {result['response_count']} responses -> {output}")
