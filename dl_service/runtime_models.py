"""Build the CPU runtime from locally unpacked files or the pinned public release."""
import hashlib
from pathlib import Path
import shutil
import tempfile
from urllib.request import urlopen
from zipfile import ZipFile

NAME = "foodsurveillance-dl-models-v2.0.zip"
URL = "https://github.com/GypsophilaOwO/Food-Surveillance/releases/download/v2.0.0/" + NAME
SHA256 = "aa247cf4d66b37f19fa6850c6b47c15f3ef9f9565fc16fe29dcf552a98cb8761"


def verify(path, expected):
    with path.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    if digest != expected:
        raise ValueError(f"SHA-256 mismatch for {path.name}. Use the unmodified v2.0 release.")


def prepare():
    files = {name: digest for digest, name in (
        line.split() for line in Path("runtime-models.sha256").read_text().splitlines()
    )}
    source = Path("artifacts")
    target = Path("runtime")
    for name in files:
        (target / name).parent.mkdir(parents=True, exist_ok=True)

    if all((source / name).is_file() for name in files):
        for name in files:
            shutil.copyfile(source / name, target / name)
    else:
        with tempfile.TemporaryDirectory() as tmp:
            archive = source / NAME
            if not archive.is_file():
                print("Fetching", URL)
                archive = Path(tmp) / NAME
                try:
                    with urlopen(URL, timeout=120) as response, archive.open("wb") as out:
                        shutil.copyfileobj(response, out, 1024 * 1024)
                except OSError as exc:
                    raise SystemExit(f"Download failed ({exc}). Place {NAME} in dl_service/artifacts/ and rebuild.") from exc
            verify(archive, SHA256)
            with ZipFile(archive) as bundle:
                for name in files:
                    with bundle.open("dl_service/artifacts/" + name) as src, (target / name).open("wb") as dst:
                        shutil.copyfileobj(src, dst)
    for name, digest in files.items():
        verify(target / name, digest)
    print(f"Verified {len(files)} CPU inference files.")


if __name__ == "__main__":
    prepare()
