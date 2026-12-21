"""Convert every corpus page with LayerUndo and save outputs/layerundo/<id>.pptx.

Two ways, same engine:
  --api            the public API (https://layerundo.com/api/v1, needs LAYERUNDO_API_KEY; 1 credit per page)
  --engine URL     the LayerUndo engine container (the image production and the home runners use), e.g.
                   http://127.0.0.1:18080. Only LayerUndo can build that image (the engine is not open source);
                   it is how the published results were made, and the engine version is recorded per page.

usage: python -I scripts/runners/layerundo.py (--api | --engine URL) [--only id,id]
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
import urllib.request
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "outputs" / "layerundo"


def http(method, url, data=None, headers=None, timeout=600):
    req = urllib.request.Request(url, data=data, method=method, headers=headers or {})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read(), r.headers


def via_engine(base: str, page: Path) -> tuple[bytes, dict]:
    health = json.loads(http("GET", base + "/health")[0])
    job = uuid.uuid4().hex[:12]
    ctype = "image/png" if page.suffix == ".png" else "image/jpeg"
    body, _ = http("POST", f"{base}/convert?job={job}&n=1", page.read_bytes(), {"Content-Type": ctype})
    res = json.loads(body)
    pptx, _ = http("POST", f"{base}/merge?job={job}&pages=1")  # what the site's download gives
    http("POST", f"{base}/forget?job={job}")
    return pptx, {"engine": health.get("engine"), "stats": {k: res.get("stats", {}).get(k)
                                                            for k in ("mode", "tables", "charts", "t_total")}}


def via_api(page: Path) -> tuple[bytes, dict]:
    key = os.environ["LAYERUNDO_API_KEY"]
    base = "https://layerundo.com/api/v1"
    auth = {"Authorization": f"Bearer {key}", "User-Agent": "image-to-pptx-bench/1.0"}
    boundary = uuid.uuid4().hex
    ctype = "image/png" if page.suffix == ".png" else "image/jpeg"
    body = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{page.name}\"\r\n"
            f"Content-Type: {ctype}\r\n\r\n").encode() + page.read_bytes() + f"\r\n--{boundary}--\r\n".encode()
    conv = json.loads(http("POST", base + "/conversions", body,
                           auth | {"Content-Type": f"multipart/form-data; boundary={boundary}"})[0])
    while conv["status"] not in ("done", "failed", "partial"):
        time.sleep(5)
        conv = json.loads(http("GET", f"{base}/conversions/{conv['id']}", headers=auth)[0])
    if conv["status"] == "failed":
        raise RuntimeError(conv.get("error") or "failed")
    pptx, _ = http("GET", f"{base}/conversions/{conv['id']}/download", headers=auth)
    return pptx, {"conversion": conv["id"]}


def main():
    ap = argparse.ArgumentParser()
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--api", action="store_true")
    g.add_argument("--engine")
    ap.add_argument("--only")
    a = ap.parse_args()
    manifest = json.loads((ROOT / "corpus" / "manifest.json").read_text(encoding="utf-8"))
    only = set(a.only.split(",")) if a.only else None
    OUT.mkdir(parents=True, exist_ok=True)
    log_path = OUT / "run-log.json"
    log = json.loads(log_path.read_text()) if log_path.exists() else {}
    for p in manifest:
        if only and p["id"] not in only:
            continue
        dst = OUT / f"{p['id']}.pptx"
        if dst.exists() and not only:
            continue
        page = ROOT / "corpus" / "pages" / p["page_file"]
        t0 = time.time()
        try:
            pptx, info = via_api(page) if a.api else via_engine(a.engine.rstrip("/"), page)
            dst.write_bytes(pptx)
            log[p["id"]] = {"ok": True, "s": round(time.time() - t0, 1), **info,
                            "when": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
        except Exception as e:  # noqa: BLE001
            log[p["id"]] = {"ok": False, "error": repr(e)[:300]}
        print(p["id"], json.dumps(log[p["id"]])[:200], flush=True)
        log_path.write_text(json.dumps(log, indent=1), encoding="utf-8")


if __name__ == "__main__":
    sys.exit(main())
