"""Draft the ground-truth text of each page: corpus/gt/<id>.txt, one text line per line.

usage: python -I scripts/make_gt.py [--only id,id] [--force]

  born-digital PDF page -> the PDF's own text layer (pdftotext -bbox-layout), line by line
  scan, photo, image     -> Tesseract, as a draft only: every such file was then checked against the page image and
                            corrected by hand (manifest field gt_method says which applies)
Lines starting with '#' are comments. Text that is part of a photo or screenshot inside the slide may be left out;
the metrics only ask how much of the listed text a tool made editable.
"""
from __future__ import annotations

import html
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TESS = {"en": "eng", "ja": "jpn+eng", "zh-Hans": "chi_sim+eng", "zh-Hant": "chi_tra+eng", "fr": "fra+eng",
        "de": "deu+eng", "es": "spa+eng", "ko": "kor+eng", "it": "ita+eng", "pt": "por+eng"}


def pdf_lines(pdf: Path, page: int) -> list[str]:
    x = subprocess.run(["pdftotext", "-bbox-layout", "-f", str(page), "-l", str(page), str(pdf), "-"],
                       capture_output=True, text=True, check=True).stdout
    out = []
    for line in re.findall(r"<line[^>]*>(.*?)</line>", x, re.S):
        words = [html.unescape(w) for w in re.findall(r"<word[^>]*>(.*?)</word>", line, re.S)]
        t = clean(" ".join(words))
        if t:
            out.append(t)
    return out


def clean(t: str) -> str:
    """Drop what a text layer has but a reader does not see: control characters, dot leaders, glyph garbage."""
    t = re.sub(r"[\x00-\x1f\x7f\ufffd]", "", t)
    t = re.sub(r"(\.\s?){3,}|…{2,}", " ", t)
    t = " ".join(w for w in t.split() if len(re.findall(r"[~=_]", w)) < 2 and w not in ("_", "-", "--"))
    return t.strip()


def ocr_lines(img: Path, lang: str) -> list[str]:
    sys.path.insert(0, str(ROOT / "scripts"))
    from score import load_bgr, ocr_lines as tess
    return tess(load_bgr(img, 1920), TESS.get(lang, "eng"))


def main():
    manifest = json.loads((ROOT / "corpus" / "manifest.json").read_text(encoding="utf-8"))
    only = set(sys.argv[sys.argv.index("--only") + 1].split(",")) if "--only" in sys.argv else None
    gt_dir = ROOT / "corpus" / "gt"
    gt_dir.mkdir(parents=True, exist_ok=True)
    for e in manifest:
        if only and e["id"] not in only:
            continue
        dst = gt_dir / f"{e['id']}.txt"
        if dst.exists() and "--force" not in sys.argv:
            continue
        if e.get("gt_method") == "pdf-text-layer":
            lines = pdf_lines(ROOT / "cache" / "src" / f"{e['source_key']}.pdf", e["page"])
        else:
            lines = ocr_lines(ROOT / "corpus" / "pages" / e["page_file"], e.get("lang", "en"))
        dst.write_text("\n".join(lines) + "\n", encoding="utf-8")
        print(e["id"], e.get("gt_method"), len(lines), "lines")


if __name__ == "__main__":
    main()
