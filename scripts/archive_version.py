"""Build local source and private reproducibility archives. Run from the repository root."""
import argparse
import hashlib
import json
import re
import shutil
from pathlib import Path
import subprocess
import tempfile
from urllib.parse import urljoin
import zipfile

from .check_deployment import EVALUATION_VERSION, VERSION

ROOT = Path(__file__).resolve().parents[1]

BASENAME = f"FoodSurveillance-v{VERSION}"
ARCHIVE = ROOT / "release" / f"archive-v{VERSION}"
PROJECT = {"docs", "src", "frontend", "scripts", "deploy", "postman", "dl_service"}
TOP = {".github/workflows/quality.yml", ".dockerignore", ".gitattributes", ".gitignore", "Dockerfile", "README.md", "CHANGELOG.md", "pom.xml",
       "启动网站.cmd", "停止网站.cmd", "打开食安平台.url", "docker-compose.yml"}
EXT = {".cjs", ".cmd", ".conf", ".css", ".html", ".in", ".java", ".js", ".json", ".md", ".mjs",
       ".ps1", ".py", ".sha256", ".sql", ".svg", ".ts", ".tsx", ".txt", ".xml", ".yml"}
VISION_WEIGHTS = {"dl_service/package_vision/models/" + name for name in (
    "anchors-v1.pt", "packaging-v1.pt", "vision-v3.pt", "refine.pt", "focus-v4.pt", "food-v4.pt")}
FRONTEND_IMAGES = {"frontend/src/assets/sunlit-kitchen-hero.jpg", "frontend/src/assets/discover-bowl.webp"}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT).decode("utf-8").strip("\n")


def source_files():
    # Never add untracked documents, local configs or generated test data to a release.
    files = git("ls-files", "--cached", "-z").rstrip("\0").split("\0")
    keep = set()
    for name in files:
        p = Path(name)
        require(not name.startswith(("docs/demo-v", "private-notes/"))
                and "redis-native" not in name.lower().split("/")
                and not p.name.lower().endswith((".fsbackup", ".fsbackup.pending")) and p.name.lower() not in
                {"public.env", "site-admin.txt", "site-otp.txt", "food.json", "cert.pem",
                 "users.acl", "probe.key", "redis-app.properties", "insight.dpapi",
                 "owner.id", "ownerdevice.exe", "ownerdevice.dll", "站主设备.cmd", "owner-device.ps1"}, "Private file " + name)
        if name == "uploads/.gitkeep" or name in TOP:
            keep.add(name)
            continue
        if p.parts[0] not in PROJECT or not (ROOT / p).is_file():
            continue
        if name.startswith(("dl_service/data/", "dl_service/artifacts/")):
            if name not in ("dl_service/data/cn_en_auto_dict.json",
                            "dl_service/data/external/gb2760_ref/common_diseases.json") and not (
                            p.parent == Path("dl_service/artifacts") and p.suffix == ".json"):
                continue
        require(not set(p.parts).intersection({"uploads", "logs", ".foodsurveillance", ".git", "target",
                                             "node_modules", "dist", "__pycache__"}), "Unexpected path " + name)
        require(not p.name.startswith(".env") and (p.suffix in EXT or p.name in {
            ".dockerignore", ".gitignore", "Dockerfile"} or name in FRONTEND_IMAGES or name in VISION_WEIGHTS
                or (p.parent == Path("scripts/demo") and p.suffix == ".csv")), "Review new source " + name)
        keep.add(name)
    require(TOP.issubset(keep), "Missing launch files")
    require(keep == set(files), "Review excluded tracked paths: " + str(sorted(set(files) - keep)))
    return sorted(keep)


def research_files():
    # Local only. No credentials, logs, local service state, uploads, or database exports.
    files = set()
    data = ROOT / "dl_service/data"
    artifacts = ROOT / "dl_service/artifacts"
    for line in (ROOT / "dl_service/runtime-models.sha256").read_text().splitlines():
        expected, name = line.split()
        require(digest(artifacts / name) == expected, "Runtime model changed " + name)
        files.add(artifacts / name)
    # Stage 1 checks the corpus signatures of all three embedding caches, including both food domains.
    for name in ("pretrained_minilm/config.json", "pretrained_minilm/pytorch_model.bin",
                 "emb_food_cn.npz", "emb_food_us.npz", "emb_inspection.npz"):
        files.add(artifacts / name)
    reference = ROOT / f"docs/public-sources-v{EVALUATION_VERSION}"
    hashes = json.loads((reference / "screen.json").read_bytes())["input_sha256"]
    for name in ("chinese_food_clean.csv", "off_food_clean.csv", "inspection_unified_clean.csv"):
        require(digest(data / name) == hashes[name], "Original CSV changed")
        files.add(data / name)
    snapshot = ROOT / "target" / f"source-audit-v{EVALUATION_VERSION}"
    files.add(snapshot / "manifest.json")
    for name, item in json.loads((reference / "manifest.json").read_bytes()).items():
        path = snapshot / "raw" / name
        require(digest(path) == item["sha256"], "Source changed " + name)
        files.add(path)
    for stage in ("eval", "repair", "compat"):
        folder = data / "raw" / f"inspection-{stage}-v{EVALUATION_VERSION}"
        require((folder / "cohort.json").is_file(), f"Missing snapshot {stage}")
        for path in folder.rglob("*"):
            if path.is_file():
                require(path.suffix in {".csv", ".json", ".html", ".ubj"}, "Unexpected research file")
                files.add(path)
    # Only the locked Q1 source material and final private score tables, never scratch runs.
    priority = data / "raw/review-priority-v2.5"
    protocol = ROOT / "docs/review-priority-v2.5"
    plan = json.loads((protocol / "cohort.json").read_bytes())
    results = json.loads((protocol / "results.json").read_bytes())
    require(plan == json.loads((priority / "cohort.json").read_bytes()), "Changed review cohort")
    require(results["scoring"] == json.loads((priority / "probabilities/models.json").read_bytes()),
            "Changed review model manifest")
    files.update({priority / "cohort.json", priority / "q1/manifest.json", priority / "probabilities/models.json"})
    for name, expected in plan["source_sha256"].items():
        require(Path(name).name == name and name.endswith(".json"), "Unexpected review source")
        path = priority / "q1/raw" / name
        require(digest(path) == expected, "Changed review source " + name)
        files.add(path)
    for name, expected in results["scoring"]["tables"].items():
        require(name in {"q1", "third", "fourth", "recent", "historical"}, "Unexpected review window")
        path = priority / "probabilities" / (name + ".csv")
        require(digest(path) == expected, "Changed review scores " + name)
        files.add(path)
    # Frozen window features are needed for phases 2–4. Exclude holdout data and reviewer notes.
    fusion = data / "raw/review-fusion-v2.6"
    manifest = fusion / "manifest.json"
    evidence = json.loads((ROOT / "docs/review-fusion-v2.6/rules.json").read_bytes())["evidence"]
    require(json.loads(manifest.read_bytes()) == evidence and evidence["scores"] == results["scoring"]["tables"],
            "Changed review feature manifest")
    files.add(manifest)
    require(set(evidence["arrays"]) == set(evidence["scores"]), "Unexpected feature windows")
    for name, expected in evidence["arrays"].items():
        path = fusion / (name + ".npy")
        require(digest(path) == expected, "Changed review features " + name)
        files.add(path)
    return sorted(p.relative_to(ROOT).as_posix() for p in files)


def fingerprint(stream):
    return hashlib.file_digest(stream, "sha256").hexdigest()


def digest(path):
    with path.open("rb") as stream:
        return fingerprint(stream)


def pack(kind, paths, folder):
    path = folder / f"{BASENAME}-{kind}.zip"
    members = {}
    root = BASENAME + "/"
    with zipfile.ZipFile(path, "x", zipfile.ZIP_DEFLATED, compresslevel=3) as z:
        for name in paths:
            src = ROOT / name
            require(src.resolve() == src and src.is_file() and src.is_relative_to(ROOT), "Bad path " + name)
            members[name] = digest(src)
            z.write(src, root + name)
        z.writestr(root + kind + ".sha256", "".join(f"{value}  {name}\n" for name, value in members.items()))
    with zipfile.ZipFile(path) as z:
        require(len(z.infolist()) == len(members)+1 and z.read(root+kind+".sha256"), "Invalid manifest")
        for name, expected in members.items():
            with z.open(root + name) as stream:
                require(fingerprint(stream) == expected == digest(ROOT / name), "Snapshot changed " + name)
    checksum = digest(path)
    path.with_suffix(".zip.sha256").write_text(f"{checksum}  {path.name}\n", encoding="ascii")
    return dict(file=path.name, bytes=path.stat().st_size, sha256=checksum, files=len(members))


def release_files(stage, commit, source):
    """Prepare a standalone, source-only directory for manual release review."""
    publish = stage / "github-release"
    publish.mkdir()
    package = stage / source["file"]
    for item in (package, package.with_suffix(".zip.sha256")):
        shutil.copyfile(item, publish / item.name)
    require(digest(publish / package.name) == source["sha256"], "Release copy differs")
    notes = (ROOT / "docs" / f"release-v{VERSION}.md").read_text(encoding="utf-8").rstrip()
    # Release notes render outside the docs directory. Pin their links to this build.
    base = f"https://github.com/GypsophilaOwO/Food-Surveillance/blob/{commit}/docs/"
    notes = re.sub(r"\]\((?!#)([^()\s]+)\)", lambda m: "](" + urljoin(base, m[1]) + ")", notes)
    body = (f"{notes}\n\n## 源码校验\n\n源码提交 `{commit}`。以下校验值仅适用于附带的源码包。\n\n"
            f"```text\n{source['sha256']}  {package.name}\n```\n")
    (publish / f"{BASENAME}-release.md").write_text(body, encoding="utf-8", newline="\n")


def clean_commit():
    require(not git("status", "--porcelain", "--untracked-files=no"), "Commit tracked changes before archiving")
    return git("rev-parse", "HEAD")


def archive(folder):
    require(not folder.exists(), "Archive already exists")
    commit = clean_commit()
    sources, research = source_files(), research_files()
    folder.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=folder.parent, prefix="archive-validation-") as tmp:
        stage = Path(tmp) / "verified"
        stage.mkdir()
        report = dict(version=VERSION, base_commit=commit, snapshot="clean-checkout",
                      source_tree=git("rev-parse", "HEAD^{tree}"),
                      entrypoint="https://web.gypsophilaowo.cn/food/", source=pack("source", sources, stage),
                      private_research=pack("research-local", research, stage))
        release_files(stage, commit, report["source"])
        output = stage / "manifest.json"
        output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8", newline="\n")
        require(clean_commit() == commit, "Revision changed during archive")
        require(not folder.exists(), "Archive already exists")
        stage.rename(folder)
    print((folder / "manifest.json").read_text(encoding="utf-8"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--directory", type=Path, default=ARCHIVE, help="New local directory under release/")
    args = parser.parse_args()
    path = args.directory.resolve()
    require(path.parent == ARCHIVE.parent and path.name.startswith("archive-v"), "Use release/archive-v*")
    archive(path)
