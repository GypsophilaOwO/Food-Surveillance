"""Build local source and private reproducibility archives. Run from the repository root."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import zipfile

from .check_deployment import EVALUATION_VERSION, VERSION
from .export_offline import ROOT, FILES, digest

BASENAME = f"FoodSurveillance-v{VERSION}"
ARCHIVE = ROOT / "release" / f"archive-v{VERSION}"
DEMO = ROOT / "release" / (BASENAME + "-Windows-x64.zip")
PROJECT = {"docs", "src", "frontend", "scripts", "deploy", "postman", "dl_service"}
TOP = {".dockerignore", ".gitattributes", ".gitignore", "Dockerfile", "README.md", "CHANGELOG.md", "pom.xml",
       "Check-Offline.cmd", "Start-Core.cmd", "Start.cmd", "Stop.cmd", "compose.ai.yml", "docker-compose.yml"}
EXT = {".cjs", ".cmd", ".conf", ".css", ".html", ".in", ".java", ".js", ".json", ".md", ".mjs",
       ".ps1", ".py", ".sha256", ".sql", ".svg", ".ts", ".tsx", ".txt", ".xml", ".yml"}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT).decode("utf-8").strip("\n")


def source_files():
    # Inspect working-tree bytes including new modules. Do not stage or export commit history.
    files = git("ls-files", "--cached", "--others", "--exclude-standard", "-z").rstrip("\0").split("\0")
    keep = set()
    for name in files:
        p = Path(name)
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
            ".dockerignore", ".gitignore", "Dockerfile"} or name == "frontend/src/assets/sunlit-kitchen-hero.jpg"
                or (p.parent == Path("scripts/demo") and p.suffix == ".csv")), "Review new source " + name)
        keep.add(name)
    require(TOP.union(FILES).issubset(keep), "Missing launch files")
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
    return sorted(p.relative_to(ROOT).as_posix() for p in files)


def fingerprint(stream):
    return hashlib.file_digest(stream, "sha256").hexdigest()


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


def windows():
    checksum = digest(DEMO)
    require(checksum == DEMO.with_suffix(".zip.sha256").read_text().split()[0], "Incorrect demo checksum")
    prefix = DEMO.stem + "/"
    with zipfile.ZipFile(DEMO) as z:
        expected = {prefix + n for n in (*FILES, "使用说明.txt", "offline-images.tar",
                                        "offline-images.json", "offline-images.sha256")}
        require(set(z.namelist()) == expected and len(z.namelist()) == len(expected), "Unexpected ZIP content")
        for name in FILES:
            require(z.read(prefix + name) == (ROOT / name).read_bytes(), "Stale offline file " + name)
        require(z.read(prefix + "使用说明.txt"), "Missing instructions")
        require(len(json.loads(z.read(prefix + "offline-images.json"))) == 5, "Image count")
        with z.open(prefix + "offline-images.tar") as stream:
            tar = fingerprint(stream)
            require(tar == z.read(prefix + "offline-images.sha256").decode().strip(), "Bad tar")
    return dict(file="../"+DEMO.name, bytes=DEMO.stat().st_size, sha256=checksum, tar_sha256=tar)


def archive(folder):
    demo = windows()
    folder.mkdir(parents=True, exist_ok=False)
    report = dict(version=VERSION, base_commit=git("rev-parse", "HEAD"), snapshot="working-tree",
                  demo=demo, source=pack("source", source_files(), folder),
                  private_research=pack("research-local", research_files(), folder))
    output = folder / "manifest.json"
    output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(output.read_text(encoding="utf-8"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--directory", type=Path, default=ARCHIVE, help="New local directory under release/")
    args = parser.parse_args()
    path = args.directory.resolve()
    require(path.parent == ARCHIVE.parent and path.name.startswith("archive-v"), "Use release/archive-v*")
    archive(path)
