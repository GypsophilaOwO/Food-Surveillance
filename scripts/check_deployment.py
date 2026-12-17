"""Read-only business checks for a local, newly seeded demo. Python 3.9+, no proxy."""
import argparse
from http.client import HTTPConnection
import json
from pathlib import Path
import re

VERSION = "2.4.1"
# Frozen evaluation data have their own release cycle.
EVALUATION_VERSION = "2.3.1"


def require(condition, label):
    if not condition:
        raise RuntimeError(label)


def check(port, mode, label=None):
    origin = f"http://127.0.0.1:{port}"
    token = None

    def request(path, body=None, content="application/json"):
        client = HTTPConnection("127.0.0.1", port, timeout=50)
        headers = {"Origin": origin}
        if body is not None:
            headers["Content-Type"] = content
            if not isinstance(body, bytes):
                body = json.dumps(body).encode()
        if token:
            headers["Authorization"] = "Bearer " + token
        try:
            client.request("GET" if body is None else "POST", path, body, headers)
            response = client.getresponse()
            require(response.status == 200, f"{path} HTTP {response.status}")
            return response.read()
        finally:
            client.close()

    def api(path, *args):
        response = json.loads(request("/api/" + path, *args))
        require(response.get("code") == 200, f"{path} API {response.get('code')} {response.get('message')}")
        return response["data"]

    html = request("/").decode()
    require("FoodSurveillance" in html and request("/trace").decode() == html, "SPA routing")
    require(f'name="application-version" content="{VERSION}"' in html, "frontend version")
    require(json.loads(request("/api/v3/api-docs"))["info"]["version"] == VERSION, "backend version")
    print("Frontend and API version", VERSION)
    audit = request(f"/inspection-compat-v{EVALUATION_VERSION}.html").decode()
    match = re.search(r'<script type="application/json" id="snapshot">(.*?)</script>', audit, re.S)
    require(match, "missing local inspection dashboard")
    cohorts = json.loads(match.group(1))
    for cohort, total in (("original", 14247), ("third", 4415), ("fourth", 1562),
                          ("recent", 1682), ("historical", 1407)):
        matrix = cohorts[cohort]["compatible"]["overall"]["confusion"]
        require(sum(map(sum, matrix)) == total, f"inspection dashboard {cohort}")
    print("Inspection dashboard, 5 cohorts")
    assets = re.findall(r'(?:src|href)="(/assets/[^"]+)"', html)
    require(assets and all(not request(a).startswith(b"<!doctype") for a in assets), "frontend assets")
    require(request("/api/ready") == b"UP", "core readiness")
    state = api("ml-inspection/dl-health")
    expected = {"ai": "UP", "core": "DISABLED", "outage": "DOWN"}[mode]
    require(state["status"] == expected, f"expected {expected}, received {state['status']}")
    if mode == "ai":
        require(all(state.get(k) for k in ("cnFoodModelLoaded", "usFoodModelLoaded", "inspectionModelLoaded",
                    "semanticEncoderLoaded", "hazardDetectorLoaded", "xgbLoaded", "ocrLoaded")), "incomplete models")
    print("Web + API ready,", state["status"])
    require(api("health-profile/disease-catalog").get("meta"), "missing disease catalog")
    for user, role in (("student_zhang", "STUDENT"), ("stall_wang", "STALL_STAFF"), ("admin", "ADMIN")):
        token = None
        session = api("auth/login", {"username": user, "password": "123456"})
        token = session["token"]
        require(api("auth/info")["role"] == role, user)
    # Check both the live service and the offline JSON reader without embedding scores.
    metrics = api("ml-inspection/model-metrics")
    for domain in ("CN", "US"):
        report = metrics["domainModels"][domain]
        require(report["domainCode"] == domain and report["testSamples"] > 0, domain)
        require(sum(map(sum, report["confusionMatrix"])) == report["testSamples"], domain + " test counts")
        require(all(0 <= report[k] <= 1 for k in ("accuracy", "macroF1", "rocAuc")), domain + " report")
    require(metrics["inspectionTestSamples"] > 0 and 0 <= metrics["inspectionBaselineAccuracy"] <= 1
            and 0 <= metrics["inspectionEnsembleFusion"]["accuracy"] <= 1, "inspection reports")
    analytics = api("ai-governance/analytics")
    review = analytics["feedbackStats"]
    require(review["modelReviewedCount"] + review["ruleReviewedCount"] + review["unverifiedReviewedCount"]
            == review["totalReviewed"], "review evidence counts")
    require((review.get("modelAgreementRate") is None) == (review["modelReviewedCount"] == 0),
            "model agreement denominator")
    require((review.get("acceptanceRate") is None) == (review["totalReviewed"] == 0), "review denominator")
    print("Domain metrics and review counts verified", review["modelReviewedCount"], review["ruleReviewedCount"])
    queue_path = "ai-governance/review-queue-page?size=10&dataDomain=CN"
    page = api(queue_path)
    summary = page["summary"]
    require(page["total"] == summary["scopeTotal"] == summary["totalReviewed"] + summary["uncertainQueueCount"],
            "review queue scope")
    require(summary["totalReviewed"] == summary["modelReviewedCount"] + summary["ruleReviewedCount"]
            + summary["unverifiedReviewedCount"], "review queue evidence counts")
    require((summary.get("modelAgreementRate") is None) == (summary["modelReviewedCount"] == 0),
            "review queue agreement denominator")
    pending = api(queue_path + "&reviewStatus=REVIEW_REQUIRED")
    require(pending["summary"] == summary and pending["total"] == summary["reviewRequiredCount"],
            "review queue filter scope")
    print("Review workbench verified", page["total"], "orders,", pending["total"], "awaiting verification")
    stats = api("ml-inspection/overview-stats")
    require(stats["totalDishes"] == 240 and stats["demoInspectionCount"] == 2400, "demo menu / inspection count")
    require(api("trace/FIELD/runs")["total"] == 0, "expected empty FIELD ledger")
    require(api("trace/DEMO/runs")["total"] == 2020, "DEMO runs")
    require(api("trace/DEMO/lots")["total"] == 528, "DEMO lots")
    lot_ids = []
    for suffix, count in (("A", 25), ("B", 28)):
        code = "D21-EGG-" + suffix
        batch = api("trace/DEMO/lots?q=" + code)["rows"][0]
        lot_ids.append(batch["lotId"])
        detail = api("trace/DEMO/lots/" + str(batch["lotId"]))
        hits = detail["hits"]
        require(detail["unit"] == "枚" and len(hits) == 2 and sum(r["used"] for r in hits) == count, code)
        require(any(r["pot"] == "D21-EGG-4" for r in detail["pending"]), "unverified run")
        mixed = next(r for r in hits if r["pot"] == "D21-EGG-2")
        run = api("trace/DEMO/runs/" + str(mixed["runId"]))
        require({"D21-EGG-A", "D21-EGG-B"} <= {i["code"] for i in run["items"]}, "mixed lot")
        print(code, count, "eggs, mixed and pending runs verified")
    before = api("incidents/DEMO")
    scope = api("incidents/DEMO/preview", {"lotIds": lot_ids})["scope"]
    require(scope["confirmed"] == 3 and scope["pending"] == 1, "recall deduplication")
    require(scope["totals"]["枚"] == {"incoming": 153, "returned": 5, "used": 53, "available": 95},
            "recall quantity reconciliation")
    require(before == api("incidents/DEMO"), "preview must not create a case")
    print("Incident preview verified: 3 confirmed, 1 pending, 53 used, 95 on hand")

    def engine(prediction):
        name = prediction["modelArchitecture"]
        require(("Fallback" in name) == (mode != "ai"), name)
        if mode == "ai":
            require("FT-Transformer" in name and prediction["confidence"] is not None, name)
        print(name)

    for domain in ("CN", "US"):
        menu = api("dish/page?size=1&dataDomain=" + domain)
        require(menu["total"] == 120, domain)
        result = api("cross-hazard/inspect-dish", {"dishId": menu["records"][0]["id"],
                     "currentStorageHours": 1.5, "currentEnvTemp": 25})["mlPrediction"]
        require(result["routedDomain"] == domain, "wrong domain")
        engine(result)
    engine(api("ml-inspection/evaluate-stall", {"stallId": 1, "dishName": "番茄炒鸡蛋",
               "facilityCategory": "restaurant_general", "violationText": "冷藏设备故障"}))
    if label and mode == "ai":
        boundary = "----FoodDemoImage"
        body = ('--' + boundary + '\r\nContent-Disposition: form-data; name="file"; filename="label.png"'
                '\r\nContent-Type: image/png\r\n\r\n').encode() + label.read_bytes() + f"\r\n--{boundary}--\r\n".encode()
        scan = api("cross-hazard/scan-label-image", body, "multipart/form-data; boundary=" + boundary)
        require(scan.get("hasIngredientList") and scan.get("detectedIngredients"), "label OCR")
        print("Label OCR verified")
    print("PASS", mode, origin)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=18080)
    parser.add_argument("--mode", choices=("ai", "core", "outage"), default="ai")
    parser.add_argument("--label", type=Path, help="Optional synthetic PNG ingredient label")
    options = parser.parse_args()
    check(options.port, options.mode, options.label)
