"""Download only the fixed, bounded samples for the v2.3.1 source review.

Run as python -B -m scripts.public_sources.fetch [--out DIRECTORY].
A new output directory creates a new snapshot. Existing verified files are reused.
"""
import argparse
import hashlib
import json
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urljoin, urlsplit

import requests
from bs4 import BeautifulSoup

DEFAULT = Path(__file__).resolve().parents[2] / "target" / "source-audit-v2.3.1"
NOTICE = {
    "sz10": "https://amr.sz.gov.cn/xxgk/qt/ztlm/spaqjg1/spaqcj/cyjytg/content/post_13082669.html",
    "sz11": "https://amr.sz.gov.cn/xxgk/qt/ztlm/spaqjg1/spaqcj/cyjytg/content/post_13099172.html",
    "sh31": "https://scjgj.sh.gov.cn/922/20261216/2c984ad6a25fa42901a27d96b853672a.html",
    "samr": "https://www.samr.gov.cn/zw/zfxxgk/fdzdgknr/spcjs/art/2026/art_72ebc93349174d019025379a91df5c7b.html",
}
ATTACHMENTS = {"sz10": 1, "sz11": 1, "sh31": 20, "samr": 18}
LOCAL_CHECKS = {
    "sc07": "https://www.shucheng.gov.cn/public/6618011/38841055.html",
    "sc08": "https://www.shucheng.gov.cn/public/6618011/38855626.html",
    "sc09": "https://www.shucheng.gov.cn/public/6618011/38885923.html",
    "xz08": "https://www.xuanzhou.gov.cn/OpennessContent/show/3815258.html",
}
CITIES = {
    "nyc": ("https://data.cityofnewyork.us/resource/43nn-pn8j.json",
            "camis,inspection_date,inspection_type,cuisine_description,violation_code,"
            "violation_description,critical_flag,score,action,record_date",
            "inspection_date,camis,inspection_type,violation_code,score"),
    "chi": ("https://data.cityofchicago.org/resource/4ijn-s7e5.json",
            "inspection_id,license_,inspection_date,inspection_type,facility_type,risk,results,violations",
            "inspection_date,inspection_id"),
}
MONTHS = ["2025-04", "2025-10", "2026-04"]
NUTRITION = "https://nlc.chinanutri.cn/fq/"
CATEGORIES = {1: "谷类", 11: "干豆", 12: "蔬菜", 15: "坚果种子", 16: "畜肉",
              18: "乳类", 19: "蛋类", 20: "鱼虾蟹贝", 22: "小吃甜饼", 23: "速食"}
OFF_QUERIES = {"general": {}, "peanut": {"allergens_tags_en": "peanuts"}}
RECIPE_OFFSETS = [10000, 600000, 1400000]
FDA = "https://api.fda.gov/food/enforcement.json"
FDA_WINDOWS = ["20250401 TO 20250630", "20251001 TO 20251231"]
MAX_BYTES = 40 * 1024 * 1024


def digest(data):
    return hashlib.sha256(data).hexdigest()


def verified(folder, name, meta):
    data = (folder / "raw" / name).read_bytes()
    if len(data) != meta.get("bytes", len(data)) or digest(data) != meta["sha256"]:
        raise ValueError(f"Snapshot mismatch for {name}. Use a new output directory.")
    return data


class Snapshot:
    def __init__(self, folder, *, offline=False):
        self.folder = folder
        self.raw = folder / "raw"
        if not offline:
            self.raw.mkdir(parents=True, exist_ok=True)
        self.index = folder / "manifest.json"
        self.files = json.loads(self.index.read_text(encoding="utf-8")) if self.index.exists() else {}
        self.http = requests.Session()
        self.http.headers["User-Agent"] = "FoodSurveillanceDataAudit/2.3.1 (local academic sample)"
        self.last = {}
        self.offline = offline
        self.used = set()

    def get(self, name, url, *, params=None, form=None, label=None):
        self.used.add(name)
        if params:
            url = requests.Request("GET", url, params=params).prepare().url
        identity = dict(url=url, form=form, label=label)
        if name in self.files:
            meta = self.files[name]
            if not all(meta[k] == v for k, v in identity.items()):
                raise ValueError(f"Sampling plan changed for {name}. Use a new output directory.")
            return verified(self.folder, name, meta)
        if self.offline:
            raise ValueError(f"Missing snapshot: {name}")
        host = urlsplit(url).hostname
        interval = 8 if host == "world.openfoodfacts.org" else .8
        for attempt in range(3):
            time.sleep(max(0, self.last.get(host, 0) + interval - time.monotonic()))
            self.last[host] = time.monotonic()
            try:
                with self.http.request("POST" if form else "GET", url, data=form,
                                       timeout=(10, 50), stream=True) as r:
                    if r.status_code == 429:
                        raise RuntimeError(f"Rate limited by {host}. Resume later.")
                    r.raise_for_status()
                    data = bytearray()
                    for chunk in r.iter_content(65536):
                        data.extend(chunk)
                        if len(data) > MAX_BYTES:
                            raise ValueError(f"Response too large for sample {name}")
                break
            except requests.RequestException:
                if attempt == 2:
                    raise
                time.sleep(2 ** (attempt + 1))
        if name.endswith(".json"):
            json.loads(data)
        if name.endswith((".xls", ".xlsx")) and not data.startswith((b"PK", b"\xd0\xcf\x11\xe0")):
            raise ValueError(f"Not a spreadsheet: {name}")
        (self.raw / name).write_bytes(data)
        self.files[name] = dict(**identity, fetched_utc=datetime.now(timezone.utc).isoformat(),
                                bytes=len(data), sha256=digest(data))
        tmp = self.index.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.files, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        tmp.replace(self.index)
        print(f"{name} {len(data):,} bytes", flush=True)
        return data


def notices(cache):
    for key, url in NOTICE.items():
        source = cache.get(key + ".html", url)
        page = BeautifulSoup(source.decode("utf-8"), "html.parser")
        links = {}
        for a in page.select("a[href]"):
            target = urljoin(url, a["href"])
            part = urlsplit(target)
            if not part.path.lower().endswith((".xlsx", ".xls")):
                continue
            if part.scheme != "https" or part.netloc != urlsplit(url).netloc:
                raise ValueError(f"Unexpected attachment host on {key}")
            links[target] = a.get_text(strip=True)
        if len(links) != ATTACHMENTS[key]:
            raise ValueError(f"Notice layout changed for {key} ({len(links)} workbooks)")
        for i, (target, title) in enumerate(links.items(), 1):
            ext = Path(urlsplit(target).path).suffix.lower()
            cache.get(f"{key}_{i:02}{ext}", target, label=title)


def cities(cache):
    for key, url in LOCAL_CHECKS.items():
        cache.get(key + ".html", url)
    for key, (url, columns, order) in CITIES.items():
        for month in MONTHS:
            end = f"{month[:4]}-{int(month[-2:])+1:02}"
            where = f"inspection_date >= '{month}-01T00:00:00' AND inspection_date < '{end}-01T00:00:00'"
            query = {"$select": columns, "$where": where, "$order": order, "$limit": 50000}
            result = json.loads(cache.get(f"{key}_{month}.json", url, params=query))
            if not 0 < len(result) < query["$limit"]:
                raise ValueError(f"Empty or potentially truncated month: {key} {month}")


def food(cache):
    for category, label in CATEGORIES.items():
        # Public first-page form on foodlist_0_<id>_0_0_0_1.htm. No login or bulk export.
        form = dict(categoryOne=category, categoryTwo=0, foodName="0", pageNum=1, field=0, flag=0)
        cache.get(f"nutri_{category}.json", NUTRITION + "FoodInfoQueryAction!queryFoodInfoList.do",
                  form=form, label=label)
    for off in RECIPE_OFFSETS:
        query = dict(dataset="xzm1999/XiaChuFang_Recipe_Corpus", config="default", split="train",
                     offset=off, length=100)
        cache.get(f"recipe_{off}.json", "https://datasets-server.huggingface.co/rows", params=query)
    for group, extra in OFF_QUERIES.items():
        query = dict(countries_tags_en="united-states", page_size=100, page=1, **extra,
                     fields="code,product_name,countries_tags,allergens_tags,traces_tags,ingredients_text,"
                            "nutriscore_grade,nova_group,additives_n,nutriments,last_modified_t")
        cache.get(f"off_{group}.json", "https://world.openfoodfacts.org/api/v2/search", params=query)


def recalls(cache):
    for window in FDA_WINDOWS:
        query = {"search": "report_date:[" + window + "]", "limit": 1000}
        data = json.loads(cache.get(f"fda_{window[:6]}.json", FDA, params=query))
        if len(data["results"]) != data["meta"]["results"]["total"]:
            raise ValueError(f"FDA window truncated: {window}")


def collect(cache):
    for block in [notices, cities, recalls, food]:
        block(cache)
    if set(cache.files) != cache.used:
        raise ValueError("Snapshot contains files outside this plan. Use a new output directory.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=DEFAULT)
    cache = Snapshot(parser.parse_args().out)
    collect(cache)
    print(f"{len(cache.files)} responses verified in {cache.folder}")
