"""Read-only deployment checks. Only public HTTPS or an explicit loopback test port."""
import argparse
import json
import re
from time import sleep

VERSION = "2.7.0"
# Frozen evaluation data have their own release cycle.
EVALUATION_VERSION = "2.3.1"
PRIORITY_PAGE = "review-priority-v2.5.html"


def require(condition, label):
    if not condition:
        raise RuntimeError(label)


def check_priority(html):
    match = re.search(r'<script id="snapshot" type="application/json">(.*?)</script>', html, re.S)
    require(match, "missing priority dashboard snapshot")
    windows = json.loads(match.group(1))
    require(set(windows) == {"q1", "recent", "historical", "third", "fourth"}, "priority windows")
    for window, cohort in windows.items():
        for variant in ("raw", "masked"):
            for budget in ("5", "10", "20", "30", "50"):
                rows = cohort[variant][budget]
                selected = rows["fifo"]["selected"]
                require(0 < selected <= cohort["rows"] and len(rows) == 7 and "stack_risk" in rows,
                        f"priority strategies {window}")
                for row in rows.values():
                    require(row["selected"] == selected and 0 <= row["hits"] <= min(selected, cohort["highest"])
                            and row["hits"] + row["missed"] == cohort["highest"], f"priority totals {window}")
    return windows["q1"]["raw"]["20"]["fifo"]["selected"]


def check(direct=False, qa_port=None):
    base = "https://web.gypsophilaowo.cn/food/"
    if qa_port is not None:
        require(isinstance(qa_port, int) and 1024 <= qa_port <= 65535, "Invalid local QA port")
        base = f"http://127.0.0.1:{qa_port}/food/"
        direct = True
    import requests
    client = requests.Session()
    client.trust_env = not direct

    def request(path):
        for attempt in range(3):
            try:
                with client.get(base + path, timeout=(12, 45), allow_redirects=False) as response:
                    require(response.status_code == 200 and response.url == base + path, "Unexpected URL")
                    require(response.headers.get("X-Food-Mode") == "accounts", "Site mode")
                    return response.content
            except (requests.ConnectionError, requests.Timeout, requests.exceptions.ChunkedEncodingError) as exc:
                if attempt == 2:
                    raise
                print("Retrying GET", base + path, type(exc).__name__, flush=True)
                sleep(1 + attempt)

    html = request("").decode()
    require("FoodSurveillance" in html and request("login").decode() == html, "SPA routing")
    require(f'name="application-version" content="{VERSION}"' in html, "Frontend version")
    require("/food/assets/" in html, "Assets outside project path")
    require(request("api/ready").strip() == b"UP", "Core services")
    state = json.loads(request("api/ml-inspection/dl-health"))["data"]
    require(state["status"] == "UP" and state["device"].startswith("cuda")
            and state["cudaAvailable"] and not state.get("forceRuleFallback"), "GPU inference")
    require(all(state.get(k) for k in ("cnFoodModelLoaded", "usFoodModelLoaded", "inspectionModelLoaded",
                "semanticEncoderLoaded", "hazardDetectorLoaded", "xgbLoaded", "ocrLoaded", "packageVisionLoaded")), "Incomplete models")
    print("Site", VERSION, state["device"])
    audit = request(f"inspection-compat-v{EVALUATION_VERSION}.html").decode()
    match = re.search(r'<script type="application/json" id="snapshot">(.*?)</script>', audit, re.S)
    require(match, "missing inspection dashboard")
    cohorts = json.loads(match.group(1))
    for cohort, total in (("original", 14247), ("third", 4415), ("fourth", 1562),
                          ("recent", 1682), ("historical", 1407)):
        matrix = cohorts[cohort]["compatible"]["overall"]["confusion"]
        require(sum(map(sum, matrix)) == total, f"inspection dashboard {cohort}")
    print("Inspection dashboard, 5 cohorts")
    print("Priority dashboard, Q1 at 20%:", check_priority(request(PRIORITY_PAGE).decode()), "reviews")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--direct", action="store_true", help="Ignore system proxy settings")
    parser.add_argument("--qa-port", type=int, help="Check an isolated instance bound to 127.0.0.1")
    args = parser.parse_args()
    check(args.direct, args.qa_port)
