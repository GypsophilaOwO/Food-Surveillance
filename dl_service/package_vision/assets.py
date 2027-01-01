import json
from pathlib import Path

MODELS = Path(__file__).resolve().parent / "models"
W = MODELS.parents[1] / "artifacts/dinov2_vits14_pretrain.pth"


def read(path):
    return json.loads(path.read_text("utf8"))


CL = read(MODELS / "classes.json")

CHECK = "b938bf1bc15cd2ec0feacfe3a1bb553fe8ea9ca46a7e1d8d00217f29aef60cd9"

URL = "https://dl.fbaipublicfiles.com/dinov2/dinov2_vits14/dinov2_vits14_pretrain.pth"


def verify_heads():
    import hashlib

    for entry in (MODELS.parent / "models.sha256").read_text("utf8").splitlines():
        expected, name = entry.split()
        if hashlib.sha256((MODELS / name).read_bytes()).hexdigest() != expected:
            raise ValueError(f"Vision model integrity error: {name}")


def prepare_backbone():
    """Explicit installation only. Inference never attempts a network request."""
    import hashlib
    import tempfile
    from urllib.request import urlopen

    verify_heads()
    if W.exists():
        if hashlib.sha256(W.read_bytes()).hexdigest() != CHECK:
            raise ValueError("DINOv2 checksum mismatch")
        return
    W.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=W.parent) as folder:
        candidate = Path(folder) / W.name
        digest = hashlib.sha256()
        with urlopen(URL, timeout=90) as source, candidate.open("wb") as target:
            for chunk in iter(lambda: source.read(1 << 20), b""):
                if target.tell() + len(chunk) > 88283115:
                    raise ValueError("Unexpected DINOv2 size")
                target.write(chunk)
                digest.update(chunk)
        if digest.hexdigest() != CHECK:
            raise ValueError("DINOv2 checksum mismatch")
        candidate.replace(W)


if __name__ == "__main__":
    import argparse

    cli = argparse.ArgumentParser()
    cli.add_argument("--prepare", action="store_true", required=True)
    cli.parse_args()
    prepare_backbone()
