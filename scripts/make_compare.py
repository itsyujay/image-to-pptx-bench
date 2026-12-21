"""samples/compare/<id>.jpg: the page and every tool's rendered output side by side (pages run by >= 3 tools)."""
import json
import sys
from pathlib import Path

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from score import load_bgr  # noqa: E402

W = 480


def label(img, text):
    bar = np.full((28, img.shape[1], 3), 255, np.uint8)
    cv2.putText(bar, text, (6, 20), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (30, 30, 30), 1, cv2.LINE_AA)
    return np.vstack([bar, img])


def main():
    man = json.loads((ROOT / "corpus" / "manifest.json").read_text(encoding="utf-8"))
    tools = sorted(p.stem for p in (ROOT / "results").glob("*.json") if p.stem != "picture-only")
    out = ROOT / "samples" / "compare"
    out.mkdir(parents=True, exist_ok=True)
    for e in man:
        have = [t for t in tools if (ROOT / "work" / t / e["id"] / "render.png").exists()
                and (ROOT / "samples" / t / f"{e['id']}.jpg").exists()]
        if len(have) < 3:
            continue
        tiles = [label(load_bgr(ROOT / "corpus" / "pages" / e["page_file"], W), "page")]
        tiles += [label(load_bgr(ROOT / "work" / t / e["id"] / "render.png", W), t) for t in have]
        h = max(t.shape[0] for t in tiles)
        tiles = [cv2.copyMakeBorder(t, 0, h - t.shape[0], 0, 6, cv2.BORDER_CONSTANT, value=(255, 255, 255)) for t in tiles]
        rows = [np.hstack(tiles[i:i + 3]) for i in range(0, len(tiles), 3)]
        wmax = max(r.shape[1] for r in rows)
        rows = [cv2.copyMakeBorder(r, 0, 6, 0, wmax - r.shape[1], cv2.BORDER_CONSTANT, value=(255, 255, 255)) for r in rows]
        cv2.imwrite(str(out / f"{e['id']}.jpg"), np.vstack(rows), [cv2.IMWRITE_JPEG_QUALITY, 75])


if __name__ == "__main__":
    main()
