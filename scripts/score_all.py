"""Score every output in outputs/<tool>/<id>.pptx; write results/<tool>.json and samples/<tool>/<id>.jpg.

usage: python -I scripts/score_all.py [TOOL ...]   (default: every directory in outputs/)
       --jobs N   parallel pages (default 6)

A page with no .pptx is "not run" when the tool's run-log has no entry for it or the free tier ran out, else "failed".
samples/<tool>/<id>.jpg = page | LibreOffice render of the output | the same with all native text removed.
"""
from __future__ import annotations

import json
import re
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from score import load_bgr, score  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
TESS = {"en": "eng", "ja": "jpn+eng", "zh-Hans": "chi_sim+eng", "zh-Hant": "chi_tra+eng", "fr": "fra+eng",
        "de": "deu+eng", "es": "spa+eng", "ko": "kor+eng", "it": "ita+eng", "pt": "por+eng"}


def one(args):
    tool, e, logged = args
    pptx = ROOT / "outputs" / tool / f"{e['id']}.pptx"
    base = {"id": e["id"], "category": e["category"]}
    if not pptx.exists():
        err = (logged or {}).get("error") or ""
        # free tier used up, or our machine could not run a browser-side tool (no GPU, out of memory): not run
        quota = bool(re.search(r"credit|free files|limit|quota|WEBGPU|GPU disconnected|renderer killed|browser has been closed",
                               err, re.I))
        return base | {"status": "failed" if logged and not quota else "not run", "error": err or None}
    work = ROOT / "work" / tool / e["id"]
    page = ROOT / "corpus" / "pages" / e["page_file"]
    try:
        r = score(page, pptx, ROOT / "corpus" / "gt" / f"{e['id']}.txt", TESS.get(e.get("lang", "en"), "eng"), work)
    except Exception as ex:  # noqa: BLE001
        return base | {"status": "failed", "error": "scoring: " + repr(ex)[:200]}
    r = base | {"status": "ok" if r.get("opens") else "failed"} | r
    if r["status"] == "ok":
        try:
            ims = [load_bgr(page, 480), load_bgr(work / "render.png", 480), load_bgr(work / "render_blank.png", 480)]
            h = max(i.shape[0] for i in ims)
            ims = [cv2.copyMakeBorder(i, 0, h - i.shape[0], 0, 6, cv2.BORDER_CONSTANT, value=(255, 255, 255))
                   for i in ims]
            d = ROOT / "samples" / tool
            d.mkdir(parents=True, exist_ok=True)
            cv2.imwrite(str(d / f"{e['id']}.jpg"), np.hstack(ims), [cv2.IMWRITE_JPEG_QUALITY, 72])
        except Exception:  # noqa: BLE001
            pass
    return r


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    jobs = int(sys.argv[sys.argv.index("--jobs") + 1]) if "--jobs" in sys.argv else 6
    if "--jobs" in sys.argv:
        args.remove(str(jobs))
    tools = args or sorted(p.name for p in (ROOT / "outputs").iterdir() if p.is_dir())
    manifest = json.loads((ROOT / "corpus" / "manifest.json").read_text(encoding="utf-8"))
    (ROOT / "results").mkdir(exist_ok=True)
    for tool in tools:
        lp = ROOT / "outputs" / tool / "run-log.json"
        log = json.loads(lp.read_text()) if lp.exists() else {}
        with ProcessPoolExecutor(jobs) as ex:
            rs = list(ex.map(one, [(tool, e, log.get(e["id"])) for e in manifest]))
        (ROOT / "results" / f"{tool}.json").write_text(json.dumps(rs, ensure_ascii=False, indent=1), encoding="utf-8")
        n_ok = sum(r["status"] == "ok" for r in rs)
        print(f"{tool}: {n_ok} ok, {sum(r['status'] == 'failed' for r in rs)} failed, "
              f"{sum(r['status'] == 'not run' for r in rs)} not run", flush=True)


if __name__ == "__main__":
    main()
