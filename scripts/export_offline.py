"""Run after a successful full build. Export only images, launchers and documentation."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import zipfile

if __package__:
    from .check_deployment import EVALUATION_VERSION, VERSION
else:
    from check_deployment import EVALUATION_VERSION, VERSION

ROOT = Path(__file__).resolve().parents[1]
FILES = ("Start.cmd", "Start-Core.cmd", "Stop.cmd", "deploy/Manage.ps1", "docker-compose.yml",
         "compose.ai.yml", "docs/deployment.md", "scripts/check_deployment.py",
         "Check-Offline.cmd", "deploy/CheckOffline.ps1", "docs/field-check-v2.3.md", "docs/incidents-v2.3.md",
         f"docs/demo-v{VERSION}.md",
         f"frontend/public/inspection-compat-v{EVALUATION_VERSION}.html")


def digest(path):
    result = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            result.update(chunk)
    return result.hexdigest()


def docker(*args):
    return subprocess.check_output(["docker", *args], cwd=ROOT, text=True).strip()


def export(folder):
    images = sorted(docker("compose", "-f", "docker-compose.yml", "-f", "compose.ai.yml",
                           "config", "--images").splitlines())
    expected = {f"foodsurveillance/{service}:{VERSION}" for service in ("frontend", "backend", "mysql-demo", "dl-service")}
    if sorted(expected | {"redis:7-alpine"}) != images:
        raise ValueError("Unexpected demo image list")
    ids = {}
    for name in images:
        if docker("image", "inspect", "--format", "{{.Os}}/{{.Architecture}}", name) != "linux/amd64":
            raise ValueError(f"Expected linux/amd64 for {name}")
        ids[name] = docker("image", "inspect", "--format", "{{.Id}}", name)
    folder.mkdir(parents=True, exist_ok=False)
    for name in FILES:
        dst = folder / name
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(ROOT / name, dst)
    (folder / "使用说明.txt").write_text(
        f"FoodSurveillance —— 食安智能溯源与 AI 预警平台  v{VERSION}\n\n"
        "1. Windows x64 电脑先安装并初始化 Docker Desktop，使用 Linux 容器。\n"
        "2. 完整解压到可写目录，双击 Start.cmd。首次校验与载入镜像需要一些时间。\n"
        "3. 打开 http://127.0.0.1:18080 ，选择快捷体验角色。仅供本机演示，请勿录入真实个人资料。\n"
        "4. 先运行 Check-Offline.cmd 自检，再用监管员进入事件处置与召回，选择模拟账本演练。\n"
        "5. 双击 Stop.cmd 停止并保留数据。基础版使用 Start-Core.cmd，不开启 AI 与 OCR。\n"
        "6. 端口占用见 docs/deployment.md，断网验收见 docs/field-check-v2.3.md，演练见 docs/incidents-v2.3.md。\n"
        "7. 请保留首次运行生成的 .foodsurveillance 目录和原始 ZIP。旧版本请单独保存，不要覆盖解压。\n"
        f"8. 仅看巡检评测可直接打开 frontend/public/inspection-compat-v{EVALUATION_VERSION}.html，无需安装 Docker。\n"
        f"9. 五分钟演示见 docs/demo-v{VERSION}.md。预置业务记录为模拟数据，联网不会自动接入商家。\n",
        encoding="utf-8-sig")
    archive = folder / "offline-images.tar"
    print("Saving:", *images, flush=True)
    docker("image", "save", "--output", str(archive), *images)
    if any(docker("image", "inspect", "--format", "{{.Id}}", name) != ids[name] for name in images):
        raise ValueError("Images changed while exporting. Retry after the other build completes.")
    (folder / "offline-images.json").write_text(json.dumps(ids, indent=2) + "\n", encoding="ascii")
    (folder / "offline-images.sha256").write_text(digest(archive) + "\n", encoding="ascii")
    print("Image archive:", archive.stat().st_size, "bytes", flush=True)
    package(folder)


def package(folder):
    # Keep an explicit allowlist even if someone starts the exported copy during packaging.
    bundle = folder.parent / (folder.name + ".zip")
    with zipfile.ZipFile(bundle, "x", zipfile.ZIP_DEFLATED, compresslevel=1, allowZip64=True) as output:
        for name in (*FILES, "使用说明.txt", "offline-images.tar", "offline-images.sha256", "offline-images.json"):
            output.write(folder / name, folder.name + "/" + name)
    checksum = digest(bundle)
    bundle.with_suffix(".zip.sha256").write_text(checksum + "  " + bundle.name + "\n", encoding="ascii")
    print(bundle, bundle.stat().st_size, checksum)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, nargs="?", default=ROOT / f"release/FoodSurveillance-v{VERSION}-Windows-x64")
    options = parser.parse_args()
    export(options.directory.resolve())
