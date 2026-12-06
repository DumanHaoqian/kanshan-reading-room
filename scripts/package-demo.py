"""Build the portable demo from a checkout: python scripts/package-demo.py."""

from pathlib import Path
from tempfile import NamedTemporaryFile
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile, ZipInfo


ROOT = Path(__file__).resolve().parents[1]
NAME = "Reading-Assistant"
OUTPUT = ROOT / "dist" / (NAME + ".zip")


def bundle_files():
    files = [ROOT / "index.html", ROOT / "home.html", ROOT / "README.md", ROOT / "LICENSE"]
    # The user guide, and the pictures README.md shows.
    files.extend([ROOT / "docs" / "USER_GUIDE.md", *(ROOT / "docs" / "readme").glob("*.webp")])
    for folder in ("src", "data"):
        files.extend(path for path in (ROOT / folder).rglob("*") if path.suffix in (".js", ".css"))
    for name in ("kanshan_server.py", "kanshan_agent.md", "kanshan_zhihu.py", "kanshan_oauth.py", "kanshan_voice.py"):
        files.append(ROOT / "scripts" / name)
    # The 伴读唱机's records, sleeves and their licences.
    music = ROOT / "music"
    files.extend([music / "README.md", *music.glob("*.mp3"), *(music / "covers").glob("*.jpg")])
    skill_root = ROOT / ".agents" / "skills"
    for folder in (ROOT / "assets", ROOT / "install", skill_root / "zhihu", skill_root / "zhihu-reading-search"):
        if not folder.is_dir():
            raise FileNotFoundError(folder)
        for path in folder.rglob("*"):
            parts = path.relative_to(folder).parts
            if path.is_file() and not any(part.startswith(".") or part == "__pycache__" for part in parts):
                files.append(path)
    return sorted(files, key=lambda path: path.relative_to(ROOT).as_posix())


def main():
    files = bundle_files()
    OUTPUT.parent.mkdir(exist_ok=True)
    with NamedTemporaryFile(dir=OUTPUT.parent, suffix=".tmp", delete=False) as temp:
        temporary_zip = Path(temp.name)
    try:
        with ZipFile(temporary_zip, "w") as archive:
            for path in files:
                entry = ZipInfo(NAME + "/" + path.relative_to(ROOT).as_posix())
                # Record Unix modes even when the release is built on Windows.
                entry.create_system = 3
                executable = path.suffix in (".command", ".sh")
                entry.external_attr = (0o100755 if executable else 0o100644) << 16
                # Audio and photos are already compressed.
                packed = ZIP_STORED if path.suffix in (".mp3", ".jpg", ".png", ".webp") else ZIP_DEFLATED
                archive.writestr(entry, path.read_bytes(), compress_type=packed)
        temporary_zip.replace(OUTPUT)
    finally:
        if temporary_zip.exists():
            temporary_zip.unlink()
    print(f"Created dist/{OUTPUT.name} ({len(files)} files, {OUTPUT.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
