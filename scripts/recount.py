"""Recount the objects in outputs/<tool>/*.pptx and update results/<tool>.json, without rendering again.

usage: python -I scripts/recount.py   (prints every page whose counts change)
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from pptx import Presentation  # noqa: E402
from score import inventory  # noqa: E402

for f in sorted((ROOT / "results").glob("*.json")):
    rows = json.loads(f.read_text(encoding="utf-8"))
    for r in rows:
        if r["status"] != "ok":
            continue
        new, _ = inventory(Presentation(str(ROOT / "outputs" / f.stem / f"{r['id']}.pptx")), 0)
        diff = {k: (r["native"].get(k), v) for k, v in new.items() if r["native"].get(k) != v}
        if diff:
            print(f.stem, r["id"], diff)
        r["native"] = new
    f.write_text(json.dumps(rows, ensure_ascii=False, indent=1), encoding="utf-8")
