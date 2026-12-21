"""Generate the AI-made slide images of the corpus (category "ai-generated").

usage: python -I gen_ai_slides.py PROMPTS.json OUTDIR [--model M] [--only id1,id2]

Uses the xAI image API (XAI_API_KEY in the environment). Writes OUTDIR/<id>.<ext> and OUTDIR/gen-log.json
(model, seconds, revised prompt). These images are made by us for the benchmark and are labelled as AI-generated
in corpus/manifest.json.
"""
import base64
import json
import os
import sys
import time
import urllib.request
from pathlib import Path

STYLE = ("Design a single 16:9 presentation slide image, like the slides NotebookLM or Gemini produce. "
         "Polished, modern, legible text rendered exactly as given, no watermark, no device frame, "
         "fill the whole canvas edge to edge. ")


def call(model, prompt, key):
    body = {"model": model, "prompt": STYLE + prompt, "n": 1, "response_format": "b64_json", "aspect_ratio": "16:9"}
    req = urllib.request.Request("https://api.x.ai/v1/images/generations", data=json.dumps(body).encode(),
                                 headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json",
                                          "User-Agent": "image-to-pptx-bench/1.0"})
    with urllib.request.urlopen(req, timeout=300) as r:
        return json.load(r)


def main():
    prompts = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8-sig"))
    if "--only" in sys.argv:
        keep = set(sys.argv[sys.argv.index("--only") + 1].split(","))
        prompts = [p for p in prompts if p["id"] in keep]
    out = Path(sys.argv[2])
    out.mkdir(parents=True, exist_ok=True)
    model = sys.argv[sys.argv.index("--model") + 1] if "--model" in sys.argv else "grok-imagine-image-2.0"
    key = os.environ["XAI_API_KEY"]
    log_path = out / "gen-log.json"
    log = json.loads(log_path.read_text()) if log_path.exists() else []
    for p in prompts:
        if any(out.glob(p["id"] + ".*")):
            continue
        t0 = time.time()
        try:
            r = call(model, p["prompt"], key)
            data = base64.b64decode(r["data"][0]["b64_json"])
            ext = "png" if data[:4] == b"\x89PNG" else "jpg"
            (out / f"{p['id']}.{ext}").write_bytes(data)
            log.append({"id": p["id"], "ok": True, "model": model, "s": round(time.time() - t0, 1),
                        "revised_prompt": r["data"][0].get("revised_prompt")})
        except Exception as e:  # noqa: BLE001
            body = e.read().decode("utf-8", "replace")[:400] if hasattr(e, "read") else ""
            log.append({"id": p["id"], "ok": False, "err": repr(e)[:200], "body": body})
        print(json.dumps(log[-1])[:300], flush=True)
    log_path.write_text(json.dumps(log, indent=1, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    main()
