#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Reproducible local benchmark suite for FoodSurveillance:
- FastAPI PyTorch inference latency & concurrency (dish / inspection / OCR label)
- Spring Boot Redis cold-after-evict vs warm-cache latency & concurrent mixed API requests
- Security verification (401 unauthenticated, 403 IDOR & RBAC, 401 after JWT logout)

Prints exact measured numbers from live HTTP calls. Nothing is hardcoded or fabricated.
"""

import argparse
import concurrent.futures
import io
import json
import os
import statistics
import time
import urllib.error
import urllib.request
import uuid
from PIL import Image, ImageDraw, ImageFont


def http_json(url: str, method: str = "GET", payload: dict | None = None, headers: dict | None = None, timeout: float = 15.0):
    req_headers = {"Accept": "application/json"}
    if headers:
        req_headers.update(headers)
    data = None
    if payload is not None:
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        req_headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=req_headers, method=method)
    t0 = time.perf_counter()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8")
            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            return resp.status, json.loads(raw), elapsed_ms
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", errors="ignore")
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        try:
            body = json.loads(raw)
        except Exception:
            body = {"raw": raw}
        return e.code, body, elapsed_ms


def build_label_png() -> bytes:
    img = Image.new("RGB", (880, 220), color=(255, 255, 255))
    draw = ImageDraw.Draw(img)
    font = None
    for candidate in ("C:/Windows/Fonts/msyh.ttc", "C:/Windows/Fonts/simhei.ttf"):
        if os.path.exists(candidate):
            font = ImageFont.truetype(candidate, 26)
            break
    if font is None:
        font = ImageFont.load_default()
    draw.text((24, 30), "食品名称：海鲜风味即食脆饼", fill=(15, 15, 15), font=font)
    draw.text((24, 84), "配料：小麦粉、鲜牛奶、花生碎、白砂糖", fill=(15, 15, 15), font=font)
    draw.text((24, 138), "食品添加剂：亚硝酸钠、日落黄、苯甲酸钠", fill=(15, 15, 15), font=font)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def percentile(sorted_vals: list[float], pct: float) -> float:
    if not sorted_vals:
        return 0.0
    idx = min(len(sorted_vals) - 1, max(0, int(round((pct / 100.0) * (len(sorted_vals) - 1)))))
    return sorted_vals[idx]


def summarize(name: str, latencies: list[float], total_wall_s: float, ok: int, total: int):
    s = sorted(latencies)
    qps = ok / total_wall_s if total_wall_s > 0 else 0.0
    print(
        f"[{name}] ok={ok}/{total} | wall={total_wall_s:.3f}s | QPS={qps:.1f} | "
        f"mean={statistics.mean(s):.2f}ms | p50={percentile(s, 50):.2f}ms | "
        f"p95={percentile(s, 95):.2f}ms | p99={percentile(s, 99):.2f}ms"
    )


def benchmark_dl(dl_url: str):
    dish_payload = {
        "dishName": "香浓花生碎鲜奶茶",
        "category": "饮品",
        "ingredients": ["花生碎", "鲜牛奶", "精制高果糖浆"],
        "ingredientCount": 3,
        "additivesCount": 1,
        "additiveStackIndex": 0.85,
        "crossRuleHits": 0,
        "maxCrossSeverity": 0,
        "containsRaw": False,
        "glycemicLoad": 70.0,
    }
    insp_payload = {
        "dishName": "泰式生鲜三文鱼轻食沙拉",
        "storageTemp": "常温",
        "facilityCategory": "school_canteen_institution",
        "inspectionCategory": "routine_cycle",
        "baselineRiskTier": 1.0,
        "prevInspections": 4.0,
        "prevHighRiskCount": 2.0,
        "prevAvgRiskScore": 65.0,
        "prevCriticalRate": 0.5,
        "daysSinceLast": 30.0,
        "violationText": "生鲜三文鱼室温存放超时，温控未达标，发现生熟交叉污染",
    }

    # Warmup
    http_json(f"{dl_url}/predict/dish", "POST", dish_payload)
    http_json(f"{dl_url}/predict/inspection", "POST", insp_payload)

    # Concurrent Dish DL (40 reqs, 8 workers)
    t0 = time.perf_counter()
    latencies = []
    ok = 0
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        futs = [pool.submit(http_json, f"{dl_url}/predict/dish", "POST", dish_payload) for _ in range(40)]
        for f in concurrent.futures.as_completed(futs):
            code, _, ms = f.result()
            latencies.append(ms)
            if code == 200:
                ok += 1
    summarize("FastAPI /predict/dish (c=8, n=40)", latencies, time.perf_counter() - t0, ok, 40)

    # Concurrent Inspection DL (40 reqs, 8 workers)
    t0 = time.perf_counter()
    latencies = []
    ok = 0
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        futs = [pool.submit(http_json, f"{dl_url}/predict/inspection", "POST", insp_payload) for _ in range(40)]
        for f in concurrent.futures.as_completed(futs):
            code, _, ms = f.result()
            latencies.append(ms)
            if code == 200:
                ok += 1
    summarize("FastAPI /predict/inspection (c=8, n=40)", latencies, time.perf_counter() - t0, ok, 40)

    # OCR label scan latency (5 sequential runs after warmup)
    png_bytes = build_label_png()
    def post_ocr():
        boundary = f"----BenchBoundary{uuid.uuid4().hex}"
        body = (
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="file"; filename="bench.png"\r\n'
            f"Content-Type: image/png\r\n\r\n"
        ).encode("utf-8") + png_bytes + f"\r\n--{boundary}--\r\n".encode("utf-8")
        req = urllib.request.Request(
            f"{dl_url}/predict/ocr-label",
            data=body,
            headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
            method="POST",
        )
        start = time.perf_counter()
        with urllib.request.urlopen(req, timeout=20) as resp:
            resp.read()
            return resp.status, (time.perf_counter() - start) * 1000.0

    post_ocr()
    ocr_lats = []
    ocr_ok = 0
    t0 = time.perf_counter()
    for _ in range(5):
        code, ms = post_ocr()
        ocr_lats.append(ms)
        if code == 200:
            ocr_ok += 1
    summarize("FastAPI /predict/ocr-label (seq, n=5)", ocr_lats, time.perf_counter() - t0, ocr_ok, 5)


def login(api_url: str, username: str, password: str) -> tuple[str, int]:
    code, body, _ = http_json(f"{api_url}/auth/login", "POST", {"username": username, "password": password})
    if code != 200 or body.get("code") != 200:
        raise RuntimeError(f"Login failed for {username}: status={code}, body={body}")
    return body["data"]["token"], int(body["data"]["user"]["id"])


def benchmark_backend(api_url: str):
    admin_token, _ = login(api_url, "admin", "123456")
    stu_token, stu_id = login(api_url, "student_zhang", "123456")
    admin_headers = {"Authorization": f"Bearer {admin_token}"}
    stu_headers = {"Authorization": f"Bearer {stu_token}"}

    # 1. Cold-after-evict vs Redis cached latency on /dish/detail-list
    cold_lats = []
    warm_lats = []
    for _ in range(5):
        http_json(f"{api_url}/dish/1/status?status=1", "POST", headers=admin_headers)
        _, _, ms_cold = http_json(f"{api_url}/dish/detail-list")
        cold_lats.append(ms_cold)
        for _ in range(4):
            _, _, ms_warm = http_json(f"{api_url}/dish/detail-list")
            warm_lats.append(ms_warm)
    print(f"[Cache Cold After Evict /dish/detail-list (n=5)] mean={statistics.mean(cold_lats):.2f}ms | min={min(cold_lats):.2f}ms | max={max(cold_lats):.2f}ms")
    print(f"[Cache Warm Hit /dish/detail-list (n=20)]         mean={statistics.mean(warm_lats):.2f}ms | p50={percentile(sorted(warm_lats), 50):.2f}ms | p95={percentile(sorted(warm_lats), 95):.2f}ms")

    # 2. Server-side pagination concurrent read benchmark
    t0 = time.perf_counter()
    page_lats = []
    page_ok = 0
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        futs = [pool.submit(http_json, f"{api_url}/dish/detail-page?page=1&size=6") for _ in range(40)]
        for f in concurrent.futures.as_completed(futs):
            code, body, ms = f.result()
            page_lats.append(ms)
            if code == 200 and body.get("code") == 200:
                page_ok += 1
    summarize("Backend /dish/detail-page (c=8, n=40)", page_lats, time.perf_counter() - t0, page_ok, 40)

    # 3. Concurrent full-stack AI cross-hazard check (Spring Boot -> FastAPI -> fallback-safe)
    t0 = time.perf_counter()
    ai_lats = []
    ai_ok = 0
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        futs = [
            pool.submit(
                http_json,
                f"{api_url}/cross-hazard/inspect-dish",
                "POST",
                {"dishId": 2, "currentStorageHours": 2.0, "currentEnvTemp": 25.0},
                admin_headers,
            )
            for _ in range(24)
        ]
        for f in concurrent.futures.as_completed(futs):
            code, body, ms = f.result()
            ai_lats.append(ms)
            if code == 200 and body.get("code") == 200:
                ai_ok += 1
    summarize("Backend /cross-hazard/inspect-dish (c=8, n=24)", ai_lats, time.perf_counter() - t0, ai_ok, 24)

    # 4. Security & IDOR & Logout Blacklist verification
    c_unauth, _, _ = http_json(f"{api_url}/health-profile/{stu_id}")
    _, b_idor, _ = http_json(f"{api_url}/health-profile/3", headers=stu_headers)
    _, b_rbac, _ = http_json(f"{api_url}/stall/1/status?status=1", "POST", headers=stu_headers)
    http_json(f"{api_url}/auth/logout", "POST", headers=stu_headers)
    c_after_logout, b_after_logout, _ = http_json(f"{api_url}/auth/info", headers=stu_headers)
    print(
        f"[Security Probe] unauth_profile_http={c_unauth}, idor_other_profile_code={b_idor.get('code')}, "
        f"rbac_student_stall_status_code={b_rbac.get('code')}, post_logout_http={c_after_logout} ({b_after_logout.get('message')})"
    )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dl-url", default="http://127.0.0.1:8000")
    parser.add_argument("--api-url", default="http://127.0.0.1:8088/api")
    parser.add_argument("--dl-only", action="store_true")
    args = parser.parse_args()

    benchmark_dl(args.dl_url)
    if not args.dl_only:
        benchmark_backend(args.api_url)


if __name__ == "__main__":
    main()
