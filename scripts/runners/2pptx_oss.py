"""Convert every corpus page with the open-source 2pptx (default mode, CPU, no API keys).

usage: docker build -t i2p-bench-2pptx-oss docker/2pptx-oss/
       python3 -I scripts/runners/2pptx_oss.py [--only id,id]
Writes outputs/2pptx-oss/<id>.pptx and run-log.json. Models are cached in cache/2pptx-home/.
"""
import json
import os
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "outputs" / "2pptx-oss"
REF = "e1b0edfce1fd9a7b9ff32e3f13a5ba5b745ada66"


def main():
    only = set(sys.argv[sys.argv.index("--only") + 1].split(",")) if "--only" in sys.argv else None
    OUT.mkdir(parents=True, exist_ok=True)
    home = ROOT / "cache" / "2pptx-home"
    home.mkdir(parents=True, exist_ok=True)
    lp = OUT / "run-log.json"
    log = json.loads(lp.read_text()) if lp.exists() else {}
    for e in json.loads((ROOT / "corpus" / "manifest.json").read_text(encoding="utf-8")):
        if (only and e["id"] not in only) or (not only and (OUT / f"{e['id']}.pptx").exists()):
            continue
        t0 = time.time()
        r = subprocess.run(["docker", "run", "--rm", "-u", f"{os.getuid()}:{os.getgid()}", "-e", "HOME=/home/u",
                            "-v", f"{home}:/home/u", "-v", f"{ROOT}:/bench", "-w", "/app", "i2p-bench-2pptx-oss",
                            "python", "cli.py", f"/bench/corpus/pages/{e['page_file']}",
                            "-o", f"/bench/outputs/2pptx-oss/{e['id']}.pptx"], capture_output=True, text=True)
        ok = r.returncode == 0 and (OUT / f"{e['id']}.pptx").exists()
        log[e["id"]] = {"ok": ok, "s": round(time.time() - t0, 1), "version": REF[:12],
                        **({} if ok else {"error": (r.stderr or r.stdout)[-300:]})}
        print(e["id"], log[e["id"]]["ok"], log[e["id"]]["s"], flush=True)
        lp.write_text(json.dumps(log, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
