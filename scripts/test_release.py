"""Public site release checks without a running database, containers or model weights."""
import json
import re
import unittest
import tempfile
from unittest.mock import patch
from pathlib import Path
from xml.etree import ElementTree

from scripts import archive_version as archiver

from scripts.archive_version import ROOT, TOP, source_files
from scripts.check_deployment import EVALUATION_VERSION, VERSION, check_priority


def read(name):
    return (ROOT / name).read_text(encoding="utf-8-sig")


class ReleaseTests(unittest.TestCase):
    def test_documentation_entry_points(self):
        self.assertIn("CHANGELOG.md", TOP)
        self.assertIn("v" + VERSION, read("CHANGELOG.md"))
        self.assertIn("CHANGELOG.md", read("README.md"))
        # Resolve local links as they appear in the source archive, including the project logo.
        for name in ("README.md", "CHANGELOG.md", "docs/README.md", "docs/deployment.md",
                     "docs/field-check-v2.3.md",
                     "docs/development.md", "docs/evaluation.md",
                     "docs/roadmap-v2.5.md", "docs/trace-rehearsal-v2.5.md",
                     "docs/engineering-v2.5.md", "docs/model-card-v2.5.md",
                     f"docs/quality-v{VERSION}.md", f"docs/release-v{VERSION}.md",
                     "docs/review-priority-v2.5/README.md",
                     "docs/review-evaluation-v2.6/README.md", "docs/review-fusion-v2.6/README.md",
                     "docs/review-calibration-v2.6/README.md", "docs/review-feedback-v2.6/README.md"):
            text = read(name)
            for link in re.findall(r'(?:\]\(|(?:href|src)=")([^)"\s]+)', text):
                path = link.split("#", 1)[0]
                if not path or "://" in path:
                    continue
                target = (ROOT / name).parent / path
                self.assertTrue(target.exists(), f"{name} -> {link}")

    def test_archives_reject_dirty_trees_and_private_files(self):
        with patch.object(archiver, "git", return_value=" M frontend/package.json"):
            with self.assertRaisesRegex(ValueError, "Commit tracked changes"):
                archiver.clean_commit()
        for private in ("docs/demo-v2.5.md", "private-notes/review.md", "deploy/site-admin.txt",
                        "deploy/site-otp.txt", "deploy/example.fsbackup", "deploy/example.fsbackup.pending",
                        "deploy/users.acl", "probe.key", "deploy/redis-app.properties", "deploy/insight.dpapi",
                        "deploy/Redis-Native/notes.txt"):
            with patch.object(archiver, "git", return_value=private + "\0") as query:
                with self.assertRaisesRegex(ValueError, "Private file"):
                    source_files()
                self.assertNotIn("--others", query.call_args.args)

    def test_unreviewed_images_stay_out_of_source_archives(self):
        with patch.object(archiver, "git", return_value="frontend/src/assets/personal-screenshot.webp\0"), \
                patch.object(Path, "is_file", return_value=True):
            with self.assertRaisesRegex(ValueError, "Review new source"):
                source_files()

    def test_release_files_exclude_local_research(self):
        with tempfile.TemporaryDirectory() as directory:
            stage = Path(directory)
            (stage / "research-local.zip").write_bytes(b"local")
            source = archiver.pack("source", ["README.md"], stage)
            archiver.release_files(stage, "a" * 40, source)
            ready = stage / "github-release"
            notes = archiver.BASENAME + "-release.md"
            self.assertEqual({item.name for item in ready.iterdir()},
                             {source["file"], source["file"] + ".sha256", notes})
            text = (ready / notes).read_text("utf-8")
            self.assertIn(archiver.digest(ready / source["file"]), text)
            self.assertIn(f"/blob/{'a'*40}/docs/quality-v{VERSION}.md", text)
            self.assertIn(f"/blob/{'a'*40}/CHANGELOG.md", text)
            with self.assertRaisesRegex(ValueError, "already exists"):
                archiver.archive(stage)

    def test_release_dependencies_and_image_change_guard(self):
        requirement = read("dl_service/requirements-docker.txt")
        self.assertRegex(requirement, r"(?m)^torch @ https://download-r2\.pytorch\.org/whl/cu\d+/.+#sha256=[0-9a-f]{64}$")
        self.assertIn("SPRING_DATA_REDIS_TIMEOUT: 2s", read("docker-compose.yml"))
        start = read("deploy/Manage.ps1")
        self.assertLess(start.index("$tag -notin $images"), start.index("if (($running -contains 'tunnel')"))
        self.assertIn("contents: read", read(".github/workflows/quality.yml"))

    def test_photo_report_counts_missing_results_and_never_credits_zoom(self):
        from scripts.package_vision_report import report
        sample = [{"id": "a", "sha256": "1", "food": "C"},
                  {"id": "b", "sha256": "2", "boxes": [[], [], [[0, 0, 1, 1]]]}]
        result = {"b": {"code": 200, "vision": {"markers": [{"kind": "zoom", "x": 0.5, "y": 0.5}]}}}
        summary = report(sample, result)
        self.assertEqual(summary["overall"]["missing"], 1)
        self.assertEqual(summary["overall"]["front"], 1)
        self.assertEqual(summary["markers"]["warning"]["hit"], 0)
        self.assertEqual(summary["markers"]["warning"]["zoomOnly"], 1)
        with self.assertRaises(ValueError):
            report(sample + [sample[0]], result)

    def test_package_vision_runtime_is_complete(self):
        from hashlib import sha256
        directory = ROOT / "dl_service/package_vision"
        expected = {Path(path).name for path in archiver.VISION_WEIGHTS}
        expected.update({"fields.json", "capture.json", "classes.json"})
        rows = [line.split() for line in read("dl_service/package_vision/models.sha256").splitlines()]
        self.assertEqual(sorted(expected), sorted(name for _, name in rows))
        for digest, name in rows:
            self.assertEqual(sha256((directory / "models" / name).read_bytes()).hexdigest(), digest, name)
        dockerfile = read("dl_service/Dockerfile")
        self.assertIn("python -m package_vision.assets --prepare", dockerfile)
        self.assertIn("COPY --from=models /build/package_vision/", dockerfile)
        self.assertIn("DL_PACKAGE_VISION=required", dockerfile)
        for path in ("deploy/Manage.ps1", "scripts/check_deployment.py", "dl_service/inspection_api.py"):
            self.assertIn("packageVisionLoaded", read(path))
        self.assertIn("http://127.0.0.1:8000/health/complete", read("deploy/Manage.ps1"))
        self.assertIn("!artifacts/dinov2_vits14_pretrain.pth", read("dl_service/.dockerignore"))

    def test_chinese_review_mounts_only_the_four_read_only_files(self):
        launcher = read("deploy/Manage.ps1")
        config = read("deploy/chinese-review.yml")
        self.assertIn("review-v" + VERSION, launcher)
        self.assertIn("Test-Path -LiteralPath $env:FOOD_REVIEW_DIR -PathType Container", launcher)
        self.assertIn("deploy/chinese-review.yml", launcher)
        self.assertNotIn("FOOD_REVIEW_DIR", read("docker-compose.yml"))
        files = {"native.npz", "boundary.npz", "config.json", "pytorch_model.bin"}
        mounts = re.findall(r"source: \$\{FOOD_REVIEW_DIR:[^}]+\}/([^\s]+)", config)
        self.assertCountEqual(mounts, files)
        self.assertEqual(config.count("source:"), len(files))
        self.assertEqual(config.count("read_only: true"), len(files))
        self.assertEqual(config.count("create_host_path: false"), len(files))
        for key, name in (("HEAD", "native.npz"), ("BOUNDARY", "boundary.npz")):
            self.assertIn(f"FS_CN_{key}: /app/review/{name}", config)
            self.assertIn(f"target: /app/review/{name}", config)
            self.assertRegex(config, f'FS_CN_{key}_SHA256: "[a-f0-9]{{64}}"')
        for name in ("config.json", "pytorch_model.bin"):
            self.assertIn(f"target: /app/artifacts/pretrained_minilm/{name}", config)
        self.assertNotIn("ports:", config)

    def test_project_versions(self):
        pom = ElementTree.parse(ROOT / "pom.xml").getroot()
        self.assertEqual(pom.findtext("{*}version"), VERSION)
        lock = json.loads(read("frontend/package-lock.json"))
        for obj in (json.loads(read("frontend/package.json")), lock, lock["packages"][""]):
            self.assertEqual(obj["version"], VERSION)
        self.assertIn(f'name="application-version" content="{VERSION}"', read("frontend/index.html"))
        java = "src/main/java/com/campus/foodsurveillance/"
        self.assertIn(f'.version("{VERSION}")', read(java + "config/SwaggerConfig.java"))
        self.assertIn(f'app.version = "{VERSION}"', read("dl_service/inspection_api.py"))
        self.assertIn('"inspection_api:app"', read("dl_service/Dockerfile"))
        for name in (java + "FoodSurveillanceApplication.java", "frontend/src/components/layout/AppShell.tsx",
                     "README.md",
                     "postman/FoodSurveillance_API_Postman_Collection.json"):
            self.assertIn("v" + VERSION, read(name), name)

    def test_review_results_and_serving_files_match(self):
        from hashlib import sha256
        from scripts.review_eval.verify import verify
        from scripts.review_fusion.verify import totals
        verify(scores=False)
        totals()
        calibration = ROOT / "docs/review-calibration-v2.6/results.json"
        report = json.loads(read("docs/review-feedback-v2.6/results.json"))
        self.assertEqual(report["phase3"], sha256(calibration.read_bytes()).hexdigest())
        phase3 = json.loads(calibration.read_bytes())
        self.assertEqual(phase3["calibration"], sha256((ROOT / "dl_service/review-calibration.json").read_bytes()).hexdigest())
        for name in ("scripts/review_guard_eval.py", "dl_service/review_guard.py", "dl_service/review_confidence.py"):
            self.assertEqual(report["source"][Path(name).name], sha256((ROOT / name).read_bytes()).hexdigest())
        summary = report["comparison"]
        previous = phase3["nycDeferral"]
        self.assertEqual(summary["missed"], previous["underestimates"])
        self.assertEqual(summary["before"]["base"]["underestimates"], previous["after"]["interceptedUnderestimates"])
        windows = [w for k, w in report["windows"].items() if k != report["development"]]
        self.assertEqual(sum(w["n"] for w in windows), summary["n"])
        for scope in ("before", "existing"):
            for method, metrics in summary[scope].items():
                self.assertLessEqual(metrics["underestimates"], metrics["errors"])
                self.assertLessEqual(metrics["errors"], metrics["reviews"])
                for metric, count in metrics.items():
                    self.assertEqual(count, sum(w[scope][method][metric] for w in windows))

    def test_archive_and_launchers(self):
        sources = set(source_files())
        self.assertIn("frontend/src/assets/discover-bowl.webp", sources)
        self.assertTrue(TOP.issubset(sources))
        for path in ("启动网站.cmd", "停止网站.cmd", "deploy/Manage.ps1"):
            self.assertIn(path, sources)
        for path in ("站主设备.cmd", "deploy/Owner-Device.ps1", "Start.cmd", "Stop.cmd", "Start-Core.cmd", "Check-Offline.cmd", "scripts/export_offline.py"):
            self.assertNotIn(path, sources)
        self.assertTrue((ROOT / "deploy/Manage.ps1").read_bytes().startswith(b"\xef\xbb\xbf"))
        self.assertIn(VERSION, read("deploy/Manage.ps1"))
        for name in sources:
            self.assertFalse(name.startswith(("docs/demo-v", "private-notes/", ".foodsurveillance/")))
            self.assertNotIn(Path(name).name, ("public.env", "site-admin.txt", "food.json", "cert.pem"))
        self.assertEqual(read("打开食安平台.url").splitlines(),
                         ["[InternetShortcut]", "URL=https://web.gypsophilaowo.cn/food/"])

    def test_local_redis_requires_acl_and_loopback(self):
        overlay = read("deploy/redis-insight.yml")
        self.assertEqual(re.findall(r'^      - "([^"]+)"$', overlay, re.M), ["127.0.0.1:16379:6379"])
        self.assertEqual(overlay.count("ports:"), 1)
        self.assertIn('"--aclfile", "/run/secrets/users.acl"', overlay)
        self.assertIn("redis-cli --user ${FOOD_REDIS_PROBE_USER:?Missing Redis probe user} --raw PING | grep -qx PONG", overlay)
        self.assertIn("file:/run/secrets/redis-app.properties", overlay)
        self.assertNotIn("insight.dpapi", overlay)
        self.assertEqual(overlay.count("create_host_path: false"), 3)
        self.assertEqual(overlay.count("read_only: true"), 3)
        start = read("deploy/Manage.ps1")
        self.assertIn("deploy/redis-insight.yml", start)
        self.assertIn("FOOD_REDIS_DIR", start)
        self.assertIn("$env:FOOD_REDIS_PROBE_USER = $probeNames[0]", start)
        self.assertIn("$probeNames.Count -ne 1", start)
        provision = read("deploy/Initialize-RedisInsight.ps1")
        self.assertIn("user default reset off", provision)
        self.assertIn("user $viewerUser reset on", provision)
        self.assertIn("user $probeUser reset on #$(Get-RedisDigest $probe) +ping", provision)
        self.assertIn("spring.data.redis.username=$appUser", provision)
        self.assertNotIn("+@all", provision)
        self.assertNotIn("nopass", provision)
        viewer = "\n".join(line for line in provision.splitlines()
                           if line.startswith(("$client =", "$meta =", "$reads =", "$cache =")) or "user $viewerUser" in line)
        self.assertNotRegex(viewer, r"\+(?:@|set|del|flush|config|eval|script|expire\b|getdel|acl\|setuser)")
        self.assertNotIn("~auth:", viewer)
        self.assertNotIn("~owner:", viewer)
        self.assertIn("($cache $reads)", viewer)

    def test_account_site_only_uses_the_tunnel_and_gpu(self):
        docker = read("docker-compose.yml")
        versions = re.findall(r"image:\s+foodsurveillance/[\w-]+:([\w.-]+)", docker)
        self.assertEqual(versions, [VERSION] * 4)
        self.assertNotIn("ports:", docker)
        self.assertEqual(docker.count("internal: true"), 3)
        self.assertIn("networks: [private, lookup]", docker)
        self.assertIn("networks: [lookup, catalog_out]", docker)
        gateway = read("deploy/catalog.conf")
        self.assertIn('User-Agent "FoodSurveillance/' + VERSION + ' (https://github.com/GypsophilaOwO/Food-Surveillance)"', gateway)
        for rule in ("proxy_pass_request_headers off;", "proxy_pass_request_body off;", "proxy_ssl_verify on;",
                     "limit_req zone=products", "server world.openfoodfacts.org:443 resolve",
                     "rate=40r/m", "proxy_next_upstream_tries 2;",
                     "https://off_api/api/v2/product/$barcode.json"):
            self.assertIn(rule, gateway)
        self.assertNotIn("openfoodfacts.org", read("frontend/nginx.conf"))
        self.assertIn("capabilities: [gpu]", docker)
        self.assertIn('DL_REQUIRE_CUDA: "1"', docker)
        self.assertNotIn("site_admin", docker)
        self.assertNotIn("site_otp", docker)
        self.assertIn("upgrade_public_passkeys.sql", read("deploy/mysql/Dockerfile"))
        self.assertIn("upgrade_public_recovery.sql", read("deploy/mysql/Dockerfile"))
        recovery = read("deploy/Upgrade-Recovery.ps1")
        self.assertLess(recovery.index("'Backup.ps1'"), recovery.index("Invoke-RecoverySql $ddl"))
        self.assertIn("~^/food/api/auth/password/ $visitor", read("frontend/nginx.conf"))
        self.assertNotIn("site-admin.txt", read("deploy/Manage.ps1"))
        self.assertIn("profiles: [publish]", docker)
        self.assertNotIn("123456", read("frontend/src/pages/auth/AuthKitchenPortal.tsx"))
        self.assertIn("proxy_set_header Authorization $http_authorization;", read("frontend/nginx.conf"))

    def test_private_owner_tool_and_disposable_qa_are_separate(self):
        for name in ("站主设备.cmd", "deploy/Owner-Device.ps1", "deploy/OwnerDevice.exe", "owner.id"):
            with self.subTest(path=name):
                self.assertNotIn(name, TOP)
                self.assertFalse((ROOT / name).exists())
                with patch.object(archiver, "git", return_value=name + "\0"):
                    with self.assertRaisesRegex(ValueError, "Private file"):
                        source_files()
        qa = read("frontend/tests/qa-permit.ps1")
        self.assertNotIn("fs-visitor", qa)
        for guard in ("$env:FS_QA_PORT -ne '19252'", "fs-qa252_mysql_data", "http://localhost:19252"):
            self.assertLess(qa.index(guard), qa.index("UPDATE site_owner_binding"))
        schedule = read("deploy/Enable-Backup.ps1")
        self.assertIn("$scriptPath = Join-Path $dest 'Backup.ps1'", schedule)
        self.assertIn("-WorkingDirectory $dest", schedule)
        self.assertLess(schedule.index("Assert-PrivatePath $dest"), schedule.index("Set-ScheduledTask -TaskName"))
        self.assertIn("Get-AuthenticodeSignature", read("deploy/Docker-Local.ps1"))
        for name in ("Backup", "Manage", "Upgrade-Security", "Upgrade-Recovery"):
            self.assertIn("Get-FoodLocalDocker", read("deploy/" + name + ".ps1"))

    def test_tunnel_retries_without_republishing_after_manual_stop(self):
        compose = read("docker-compose.yml")
        tunnel = compose.split("\n  tunnel:\n", 1)[1].split("\n  dl-service:", 1)[0]
        self.assertRegex(tunnel, r"(?m)^    restart: on-failure$")
        self.assertRegex(tunnel, r"(?m)^    dns: \[[\d.]+, [\d.]+\]$")
        self.assertEqual(compose.count("\n    dns:"), 1)
        launcher = read("deploy/Manage.ps1")
        start = launcher.split("    Confirm-Engine\n", 1)[1]
        self.assertLess(start.index("up -d --no-deps"), start.index("$publishing = $false"))
        self.assertLess(start.index("$publishing = $false"), start.index("Confirm-SiteTunnel -WaitSeconds"))
        self.assertIn("stop --timeout 10 tunnel", launcher.split("if ($Action -eq 'Stop')", 1)[1].split("return", 1)[0])

    def test_priority_dashboard_ships_and_is_checked(self):
        name = "review-priority-v2.5.html"
        self.assertIn(name, read("scripts/check_deployment.py"))
        html = read("frontend/public/" + name)
        self.assertEqual(check_priority(html), 209)
        with self.assertRaisesRegex(RuntimeError, "missing priority"):
            check_priority(read("frontend/index.html"))
        with self.assertRaisesRegex(RuntimeError, "priority totals"):
            check_priority(html.replace('"missed":', '"missed":-1,"unused":', 1))

    def test_model_card_uses_the_two_distinct_denominators(self):
        card = read("docs/model-card-v2.5.md")
        legacy = json.loads(read(f"docs/inspection-compat-v{EVALUATION_VERSION}/results.json"))
        original = legacy["original"]["ft"]["overall"]
        self.assertIn(f'{original["correct"] / original["rows"]:.2%}', card)
        self.assertIn(f'{original["rows"]:,} 次巡检', card)

        experiment = json.loads(read("docs/review-priority-v2.5/results.json"))
        sample = experiment["windows"][experiment["primary"]]
        methods = sample["raw"]["20"]
        self.assertIn(f'{sample["rows"]:,} 次检查', card)
        self.assertIn(f'{methods["fifo"]["selected"]} 个名额', card)
        for name in ("fifo", "stack_risk"):
            row = methods[name]
            hits, total = row["hits"], sample["highest"]
            self.assertIn(f'| {hits} / {total} | {hits/total:.2%} | {hits/row["selected"]:.2%} | {total-hits} |', card)
        low, high = sample["bootstrap"]["intervals"]["delta"]
        self.assertIn(f'{100*low:.2f} 至 {100*high:.2f} 个百分点', card)

    def test_backend_restart_proxy(self):
        proxy = read("frontend/nginx.conf").split("location /food/api/ {", 1)[1].split("location /food/assets/", 1)[0]
        self.assertIn("resolver 127.0.0.11 valid=2s ipv6=off;", proxy)
        self.assertIn("resolver_timeout 2s;", proxy)
        self.assertIn("proxy_connect_timeout 3s;", proxy)
        self.assertIn("proxy_pass $backend;", proxy)
        self.assertIn("proxy_read_timeout 60s;", proxy)
        self.assertNotIn("non_idempotent", proxy)

    def test_account_limit_uses_the_path_before_proxy_rewrite(self):
        nginx = read("frontend/nginx.conf")
        mapping = nginx.split("map $uri $auth_limit {", 1)[1].split("}", 1)[0]
        for route in ("/food/api/auth/login", "/food/api/auth/register", "~^/food/api/auth/passkey/"):
            self.assertIn(route + " $visitor;", mapping)
        self.assertIn('default "";', mapping)
        self.assertIn("limit_req_zone $account_key zone=accounts:", nginx)
        proxy = nginx.split("location /food/api/ {", 1)[1].split("location /food/assets/", 1)[0]
        self.assertLess(proxy.index("set $account_key $auth_limit;"), proxy.index("rewrite ^/food"))
        self.assertIn("limit_req zone=accounts ", proxy)

    def test_dashboard_denominators_and_privacy(self):
        page = "frontend/public/inspection-compat-v" + EVALUATION_VERSION + ".html"
        self.assertTrue((ROOT / page).is_file())
        self.assertIn("href={import.meta.env.BASE_URL + '" + Path(page).name + "'}", read("frontend/src/pages/trace/TracePage.tsx"))
        match = re.search(r'<script type="application/json" id="snapshot">(.*?)</script>', read(page), re.S)
        self.assertIsNotNone(match)
        data = json.loads(match[1])
        report = json.loads(read(f"docs/inspection-compat-v{EVALUATION_VERSION}/results.json"))
        self.assertEqual(set(data), {"original", "third", "fourth", "recent", "historical"})
        for name, group in data.items():
            for model in ("ft", "direct", "compatible"):
                for level in ("overall", "cities", "months"):
                    self.assertEqual(group[model].get(level), report[name][model].get(level))
                metrics = group[model]["overall"]
                self.assertEqual(metrics["rows"], sum(map(sum, metrics["confusion"])))
                self.assertEqual(metrics["highest_hits"], metrics["confusion"][3][3])
        for key in ("entity_id", "violation_text", "source_row", "full_text", "native_result", "dba"):
            self.assertNotIn(f'"{key}"', match[1])


if __name__ == "__main__":
    unittest.main()
