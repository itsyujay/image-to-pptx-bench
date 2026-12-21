"""Rebuild corpus/pages/ from the original sources listed in corpus/manifest.json.

usage: python -I scripts/build_corpus.py [--check | --update]

For each entry: download `file_url` into cache/src/ (once), then
  PDF   -> render page `page` to corpus/pages/<id>.png, 1920 px wide (pdftoppm)
  image -> copy (PNG/JPEG kept as they are; other formats converted to PNG)
AI-generated pages live in corpus/ai/ and are copied. --check only compares sha256 with the manifest;
--update writes the sha256 of the built pages into the manifest (maintainers, after adding pages).
The page images are also in the repository, so this is for verifying them or for rebuilding after a change.
"""
from __future__ import annotations

import hashlib
import json
import shutil
import subprocess
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PAGES = ROOT / "corpus" / "pages"
CACHE = ROOT / "cache" / "src"
WIDTH = 1920


def sha256(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()


def fetch(url: str, dst: Path):
    if dst.exists():
        return
    dst.parent.mkdir(parents=True, exist_ok=True)
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (image-to-pptx-bench)"})
    with urllib.request.urlopen(req, timeout=300) as r, open(dst.with_suffix(".part"), "wb") as f:
        shutil.copyfileobj(r, f)
    dst.with_suffix(".part").rename(dst)


def build(e: dict) -> Path:
    if e.get("generated_by"):  # made by us: the original is kept in corpus/ai/
        shutil.copyfile(ROOT / "corpus" / "ai" / e["page_file"], PAGES / e["page_file"])
        return PAGES / e["page_file"]
    ext = Path(e["source_file"]).suffix.lower()
    src = CACHE / f"{e['source_key']}{ext}"
    fetch(e["file_url"], src)
    if e.get("source_sha256") and sha256(src) != e["source_sha256"]:
        print(f"  {e['id']}: source changed upstream (sha256 differs)", file=sys.stderr)
    dst = PAGES / e["page_file"]
    if ext == ".pdf":
        subprocess.run(["pdftoppm", "-png", "-singlefile", "-f", str(e["page"]), "-l", str(e["page"]),
                        "-scale-to-x", str(WIDTH), "-scale-to-y", "-1", str(src), str(dst.with_suffix(""))],
                       check=True)
    elif ext in (".png", ".jpg", ".jpeg"):
        shutil.copyfile(src, dst)
    else:
        from PIL import Image
        Image.open(src).convert("RGB").save(dst)
    if e.get("crop"):  # [left, top, right, bottom] in rendered pixels; reason in crop_note
        from PIL import Image
        Image.open(dst).crop(tuple(e["crop"])).save(dst)
    return dst


def main():
    manifest = json.loads((ROOT / "corpus" / "manifest.json").read_text(encoding="utf-8"))
    PAGES.mkdir(parents=True, exist_ok=True)
    bad = 0
    for e in manifest:
        p = PAGES / e["page_file"]
        if "--check" not in sys.argv:
            p = build(e)
        if "--update" in sys.argv:
            e["sha256"] = sha256(p)
        ok = p.exists() and sha256(p) == e.get("sha256")
        bad += not ok
        print(("ok  " if ok else "DIFF"), e["id"])
    if "--update" in sys.argv:
        (ROOT / "corpus" / "manifest.json").write_text(json.dumps(manifest, indent=1, ensure_ascii=False) + "\n",
                                                       encoding="utf-8")
    print(f"{len(manifest) - bad}/{len(manifest)} pages match the manifest")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
