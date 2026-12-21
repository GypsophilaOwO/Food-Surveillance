"""Offline release checks without a running database, containers or model weights."""
import json
import re
import unittest
from pathlib import Path
from xml.etree import ElementTree

from scripts.archive_version import BASENAME, ROOT, TOP
from scripts.check_deployment import EVALUATION_VERSION, VERSION
from scripts.export_offline import FILES


def read(name):
    return (ROOT / name).read_text(encoding="utf-8-sig")


class ReleaseTests(unittest.TestCase):
    def test_documentation_entry_points(self):
        self.assertIn("CHANGELOG.md", TOP)
        self.assertIn("v" + VERSION, read("CHANGELOG.md"))
        self.assertIn("CHANGELOG.md", read("README.md"))
        # Resolve local links as they appear in the source archive, including the project logo.
        for name in ("README.md", "CHANGELOG.md", "docs/README.md",
                     "docs/development.md", "docs/evaluation.md",
                     "docs/roadmap-v2.5.md", "docs/trace-rehearsal-v2.5.md",
                     "docs/review-priority-v2.5/README.md"):
            text = read(name)
            for link in re.findall(r'(?:\]\(|(?:href|src)=")([^)"\s]+)', text):
                path = link.split("#", 1)[0]
                if not path or "://" in path:
                    continue
                target = (ROOT / name).parent / path
                self.assertTrue(target.exists(), f"{name} -> {link}")

    def test_project_versions(self):
        pom = ElementTree.parse(ROOT / "pom.xml").getroot()
        self.assertEqual(pom.findtext("{*}version"), VERSION)
        lock = json.loads(read("frontend/package-lock.json"))
        for obj in (json.loads(read("frontend/package.json")), lock, lock["packages"][""]):
            self.assertEqual(obj["version"], VERSION)
        self.assertIn(f'name="application-version" content="{VERSION}"', read("frontend/index.html"))
        java = "src/main/java/com/campus/foodsurveillance/"
        self.assertIn(f'.version("{VERSION}")', read(java + "config/SwaggerConfig.java"))
        self.assertIn(f'version="{VERSION}"', read("dl_service/app.py"))
        for name in (java + "FoodSurveillanceApplication.java", "frontend/src/components/layout/AppShell.tsx",
                     "frontend/src/pages/auth/AuthKitchenPortal.tsx", "README.md",
                     "postman/FoodSurveillance_API_Postman_Collection.json"):
            self.assertIn("v" + VERSION, read(name), name)

    def test_archive_and_launchers(self):
        for name in TOP.union(FILES):
            self.assertTrue((ROOT / name).is_file(), name)
        self.assertEqual(len(FILES), len(set(FILES)))
        self.assertIn(BASENAME + "-Windows-x64.zip", read("docs/deployment.md"))
        for name in FILES:
            self.assertFalse({".foodsurveillance", "uploads", "logs", "target", "release"} & set(Path(name).parts))
            self.assertNotIn(".env", name)
        for name in ("deploy/Manage.ps1", "deploy/CheckOffline.ps1"):
            self.assertTrue((ROOT / name).read_bytes().startswith(b"\xef\xbb\xbf"))
            self.assertIn(VERSION, read(name))
            self.assertIn("runtime-v" + VERSION.replace(".", "") + ".env", read(name))
        self.assertIn(re.escape(VERSION), read("deploy/CheckOffline.ps1"))
        docker = read("docker-compose.yml") + "\n" + read("compose.ai.yml")
        versions = re.findall(r"image:\s+foodsurveillance/[\w-]+:([\d.]+)", docker)
        self.assertEqual(versions, [VERSION]*4)
        self.assertIn("127.0.0.1:$" + "{FS_PORT:-18080}:80", docker)
        self.assertIn("foodsurveillance-demo-v" + VERSION.replace(".", ""), docker)

    def test_backend_restart_proxy(self):
        proxy = read("frontend/nginx.conf").split("location /api/ {", 1)[1].split("}", 1)[0]
        self.assertIn("resolver 127.0.0.11 valid=1s ipv6=off;", proxy)
        self.assertIn("resolver_timeout 2s;", proxy)
        self.assertIn("proxy_connect_timeout 2s;", proxy)
        self.assertIn("proxy_pass $backend;", proxy)
        self.assertIn("proxy_read_timeout 60s;", proxy)
        self.assertNotIn("non_idempotent", proxy)

    def test_dashboard_denominators_and_privacy(self):
        page = "frontend/public/inspection-compat-v" + EVALUATION_VERSION + ".html"
        self.assertIn(page, FILES)
        self.assertIn('href="/' + Path(page).name + '"', read("frontend/src/pages/trace/TracePage.tsx"))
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
