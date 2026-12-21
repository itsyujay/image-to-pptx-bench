"""Baseline: the page placed as one full-slide picture (what 'insert picture' or an image-only export gives).

It is not editable at all; it shows what the visual score looks like when nothing is rebuilt.
usage: python -I scripts/runners/picture_only.py
"""
import json
from pathlib import Path

from PIL import Image
from pptx import Presentation
from pptx.util import Emu

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "outputs" / "picture-only"


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    for e in json.loads((ROOT / "corpus" / "manifest.json").read_text(encoding="utf-8")):
        page = ROOT / "corpus" / "pages" / e["page_file"]
        w, h = Image.open(page).size
        prs = Presentation()
        prs.slide_width = Emu(12192000)
        prs.slide_height = Emu(round(12192000 * h / w))
        s = prs.slides.add_slide(prs.slide_layouts[6])
        s.shapes.add_picture(str(page), 0, 0, prs.slide_width, prs.slide_height)
        prs.save(str(OUT / f"{e['id']}.pptx"))


if __name__ == "__main__":
    main()
