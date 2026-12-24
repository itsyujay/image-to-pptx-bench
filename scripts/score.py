"""Score one converted slide (.pptx) against the page image it was made from.

usage: python -I scripts/score.py PAGE_IMAGE OUT_PPTX GT_TXT [--lang eng] [--work DIR] [--json OUT]

All metrics are per page; see METRICS.md for the definitions in plain words.

  opens         python-pptx parses the file and LibreOffice renders it
  ssim          grayscale SSIM between the LibreOffice render of slide 1 and the page, both 1280 px wide
  text_editable share of ground-truth characters (corpus/gt/<id>.txt, one line per text line) that are found in
                native, editable text: text boxes, table cells, chart titles/labels/values. A line counts when at
                80 % similar to one stretch of native text (rapidfuzz partial_ratio; whitespace, bullets, case ignored), weighted by its length; when the
                whole line is not found, its space-separated parts are looked up one by one (table rows).
  text_baked    share of ground-truth characters that are still readable (Tesseract) after every native text run
                is emptied and native charts are removed: text left inside pictures, i.e. not editable, or a
                duplicate under a text box
  ghost_text    the part of text_baked whose line is also in native text (the same words twice: once editable,
                once painted underneath)
  objects       pictures (not counting one full-slide background), autoshapes/freeforms and tables on the slide:
                things a user can move or restyle on their own
  tables/charts native PowerPoint tables and charts
  full_slide_picture  the slide has a picture (or picture background) covering >= 90 % of it
"""
from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import tempfile
import unicodedata
from pathlib import Path

import cv2
import numpy as np
from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE_TYPE
from skimage.metrics import structural_similarity

W = 1280
A = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
P = "{http://schemas.openxmlformats.org/presentationml/2006/main}"
C = "{http://schemas.openxmlformats.org/drawingml/2006/chart}"


def norm(s: str) -> str:
    s = unicodedata.normalize("NFKC", s).lower()
    return re.sub(r"[\s·•●▪■◆○◦►▶➢✓✔\-–—_|]+", "", s)


def ocr_lines(img_bgr: np.ndarray, lang: str) -> list[str]:
    """Tesseract line OCR (an engine none of the tested tools is known to use for its own text)."""
    import pytesseract
    rgb = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2RGB)
    up = cv2.resize(rgb, None, fx=2, fy=2, interpolation=cv2.INTER_CUBIC)
    d = pytesseract.image_to_data(up, lang=lang, config="--psm 11", output_type=pytesseract.Output.DICT)
    lines: dict[tuple, list[str]] = {}
    for i, t in enumerate(d["text"]):
        if not t.strip() or float(d["conf"][i]) < 60:
            continue
        lines.setdefault((d["block_num"][i], d["par_num"][i], d["line_num"][i]), []).append(t)
    cjk = any(x in lang for x in ("jpn", "chi", "kor"))
    out = [("" if cjk else " ").join(v) for v in lines.values()]
    return [t for t in out if norm(t)]


def render(pptx: Path, outdir: Path) -> list[Path]:
    outdir.mkdir(parents=True, exist_ok=True)
    prof = Path(tempfile.mkdtemp(prefix="lo-"))
    try:
        subprocess.run(["soffice", f"-env:UserInstallation=file://{prof}", "--headless", "--convert-to", "pdf",
                        "--outdir", str(outdir), str(pptx)], check=True, capture_output=True, timeout=300)
    finally:
        shutil.rmtree(prof, ignore_errors=True)
    pdf = outdir / (pptx.stem + ".pdf")
    if not pdf.exists():
        raise RuntimeError("LibreOffice produced no PDF")
    for p in outdir.glob(pptx.stem + "-*.png"):
        p.unlink()
    subprocess.run(["pdftoppm", "-png", "-f", "1", "-l", "1", "-scale-to-x", str(W), "-scale-to-y", "-1", str(pdf),
                    str(outdir / pptx.stem)], check=True, timeout=300)
    return sorted(outdir.glob(pptx.stem + "-*.png"))


def iter_shapes(shapes):
    for sh in shapes:
        if sh.shape_type == MSO_SHAPE_TYPE.GROUP:
            yield from iter_shapes(sh.shapes)
        else:
            yield sh


def shown_as(v: float, code: str | None) -> str | None:
    """A number the way its format code writes it ('0"k"' -> 205k, '0%' -> 28%); None for codes not covered."""
    m = re.fullmatch(r'((?:"[^"]*"|[$€£¥+(-])*)(#,##)?0(\.0+)?(,*)((?:"[^"]*"|[%)])*)', (code or "").split(";")[0].strip())
    if not m:
        return None
    pre, sep, dec, scale, suf = m.groups()
    v = v / 1000 ** len(scale) * (100 if "%" in re.sub(r'"[^"]*"', "", suf) else 1)
    n = f"{abs(v):,.{len(dec) - 1 if dec else 0}f}"
    return ("-" if v < 0 else "") + pre.replace('"', "") + (n if sep else n.replace(",", "")) + suf.replace('"', "")


def chart_texts(ch) -> list[str]:
    """What a native chart writes on the slide: title, names, values (plain, and as its labels format them) and the
    numbers of its value axes."""
    out = []
    try:
        if ch.has_title and ch.chart_title.has_text_frame:
            out.append(ch.chart_title.text_frame.text)
    except Exception:  # noqa: BLE001
        pass
    try:
        out.extend(str(c) for c in ch.plots[0].categories)
    except Exception:  # noqa: BLE001
        pass
    for pl in ch.plots:
        for se in pl.series:
            out.append(str(se.name or ""))
            try:
                vals = [v for v in se.values if v is not None]
                out.extend(f"{v:g}" for v in vals)
                for code in {e.get("formatCode") for e in se._element.iter(f"{C}numFmt")}:
                    out.extend(t for t in (shown_as(v, code) for v in vals) if t)
            except Exception:  # noqa: BLE001
                pass
    for ax in ch._chartSpace.iter(f"{C}valAx"):
        get = lambda tag: next((e.get("val") for e in ax.iter(C + tag)), None)  # noqa: E731
        lo, hi, step = get("min"), get("max"), get("majorUnit")
        if get("delete") == "1" or get("tickLblPos") == "none" or None in (lo, hi, step) or float(step) <= 0:
            continue
        code = next((e.get("formatCode") for e in ax.findall(f"{C}numFmt")), None)
        v, n = float(lo), 0
        while v <= float(hi) + 1e-9 * abs(float(step)) and n < 60:
            out.append(shown_as(v, code) or f"{v:g}")
            v, n = v + float(step), n + 1
    return [t for t in out if t]


def plain_text_box(sh) -> bool:
    """Text with no visible fill, outline or theme style: a text box, whether or not the file marks it txBox="1"
    (PptxGenJS does not, and python-pptx then reports an AUTO_SHAPE)."""
    if not (getattr(sh, "has_text_frame", False) and sh.has_text_frame and sh.text_frame.text.strip()):
        return False
    sp = sh._element.spPr
    fills = ("solidFill", "gradFill", "blipFill", "pattFill", "grpFill")
    ln = sp.find(f"{A}ln")
    return (not any(sp.find(f"{A}{k}") is not None for k in fills)
            and (ln is None or not any(ln.find(f"{A}{k}") is not None for k in fills))
            and sh._element.find(f"{P}style") is None)


def inventory(prs: Presentation, idx: int):
    slide = prs.slides[idx]
    area = float(prs.slide_width * prs.slide_height)
    inv = {"slides": len(prs.slides), "text_boxes": 0, "tables": 0, "table_cells": 0, "charts": 0,
           "autoshapes": 0, "pictures": 0, "picture_area": 0.0, "full_slide_picture": False, "groups": 0,
           "bulleted_paragraphs": 0}
    texts = []
    bg = slide._element.find(f"{P}cSld/{P}bg")
    if bg is not None and bg.find(f".//{A}blip") is not None:
        inv["full_slide_picture"] = True
        inv["picture_background"] = True
    inv["groups"] = sum(1 for sh in slide.shapes if sh.shape_type == MSO_SHAPE_TYPE.GROUP)
    for sh in iter_shapes(slide.shapes):
        if getattr(sh, "has_table", False) and sh.has_table:
            inv["tables"] += 1
            for row in sh.table.rows:
                for c in row.cells:
                    if c.text.strip():
                        inv["table_cells"] += 1
                        texts.append(c.text)
            continue
        if getattr(sh, "has_chart", False) and sh.has_chart:
            inv["charts"] += 1
            texts.extend(chart_texts(sh.chart))
            continue
        st = sh.shape_type
        if st == MSO_SHAPE_TYPE.PICTURE or sh.__class__.__name__ == "Picture":
            inv["pictures"] += 1
            try:
                a = (sh.width * sh.height) / area
                inv["picture_area"] += a
                if a >= 0.9:
                    inv["full_slide_picture"] = True
            except TypeError:
                pass
        elif st in (MSO_SHAPE_TYPE.AUTO_SHAPE, MSO_SHAPE_TYPE.FREEFORM, MSO_SHAPE_TYPE.LINE) or \
                sh.__class__.__name__ == "Connector":
            # a plain rectangle over the whole slide is its background, not an object
            covers = (sh.width or 0) * (sh.height or 0) >= 0.9 * area
            if not plain_text_box(sh) and not covers:
                inv["autoshapes"] += 1
        if getattr(sh, "has_text_frame", False) and sh.has_text_frame and sh.text_frame.text.strip():
            inv["text_boxes"] += 1
            texts.append(sh.text_frame.text)
            for p in sh.text_frame.paragraphs:
                pPr = p._p.pPr
                if pPr is not None and (pPr.find(f"{A}buChar") is not None or pPr.find(f"{A}buAutoNum") is not None):
                    inv["bulleted_paragraphs"] += 1
    full_bg = 1 if inv["full_slide_picture"] and not inv.get("picture_background") else 0
    inv["objects"] = inv["pictures"] - full_bg + inv["autoshapes"] + inv["tables"]
    inv["picture_area"] = round(inv["picture_area"], 3)
    return inv, texts


def blank_text(src: Path, dst: Path):
    prs = Presentation(str(src))
    for slide in prs.slides:
        for sh in list(iter_shapes(slide.shapes)):
            if getattr(sh, "has_chart", False) and sh.has_chart:
                sh._element.getparent().remove(sh._element)
                continue
            frames = []
            if getattr(sh, "has_table", False) and sh.has_table:
                frames = [c.text_frame for row in sh.table.rows for c in row.cells]
            elif getattr(sh, "has_text_frame", False) and sh.has_text_frame:
                frames = [sh.text_frame]
            for tf in frames:
                for p in tf.paragraphs:
                    for r in p.runs:
                        r.text = ""
                    for fld in p._p.findall(f"{A}fld"):
                        p._p.remove(fld)
    prs.save(str(dst))


def match_ratio(line: str, corpus: str) -> float:
    """How much of `line` is found, in order, inside `corpus` (both normalised)."""
    if not line or line in corpus:
        return 1.0
    # similarity to the best-matching stretch of the corpus (one place, not characters picked from all over)
    from rapidfuzz import fuzz
    return fuzz.partial_ratio(line, corpus) / 100.0


def load_bgr(p: Path, width=W):
    img = cv2.imdecode(np.fromfile(str(p), np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        raise RuntimeError(f"cannot read {p}")
    return cv2.resize(img, (width, round(img.shape[0] * width / img.shape[1])), interpolation=cv2.INTER_AREA)


def read_gt(p: Path) -> list[str]:
    return [l for l in p.read_text(encoding="utf-8").splitlines() if norm(l) and not l.startswith("#")]


def score(page: Path, pptx: Path, gt: Path, lang: str = "eng", work: Path | None = None) -> dict:
    work = work or Path(tempfile.mkdtemp(prefix="score-"))
    work.mkdir(parents=True, exist_ok=True)
    res: dict = {"opens": False}
    try:
        prs = Presentation(str(pptx))
        inv, native = inventory(prs, 0)
        local = work / "out.pptx"
        shutil.copyfile(pptx, local)
        png = render(local, work / "render")[0]
        res["opens"] = True
    except Exception as e:  # noqa: BLE001
        res["error"] = repr(e)[:300]
        return res
    res["native"] = inv
    src = load_bgr(page)
    out = load_bgr(png)
    if abs(out.shape[0] - src.shape[0]) > 2:
        res["aspect_mismatch"] = round(out.shape[0] / src.shape[0], 3)
    out = cv2.resize(out, (src.shape[1], src.shape[0]), interpolation=cv2.INTER_AREA)
    g1, g2 = cv2.cvtColor(src, cv2.COLOR_BGR2GRAY), cv2.cvtColor(out, cv2.COLOR_BGR2GRAY)
    res["ssim"] = round(float(structural_similarity(g1, g2, data_range=255)), 4)
    cv2.imwrite(str(work / "render.png"), out)

    gt_lines = read_gt(gt)
    native_corpus = norm("\n".join(native))
    total = sum(len(norm(l)) for l in gt_lines) or 1
    editable = 0.0
    per_line = []
    for l in gt_lines:
        n = norm(l)
        r = match_ratio(n, native_corpus)
        got = len(n) * r if r >= 0.8 else 0.0
        if got == 0.0 and len(l.split()) > 1:
            # a table row or a multi-column line can be split over several boxes in another order:
            # then each space-separated part is looked up on its own
            for part in l.split():
                m = norm(part)
                rp = match_ratio(m, native_corpus) if m else 0.0
                if rp >= 0.8:
                    got += len(m) * rp
        per_line.append([l, round(got / max(len(n), 1), 3)])
        editable += got
    res["gt_chars"] = total
    res["text_editable"] = round(editable / total, 4)

    blank = work / "blank.pptx"
    blank_text(local, blank)
    bimg = load_bgr(render(blank, work / "render_blank")[0])
    bimg = cv2.resize(bimg, (src.shape[1], src.shape[0]), interpolation=cv2.INTER_AREA)
    cv2.imwrite(str(work / "render_blank.png"), bimg)
    residual = ocr_lines(bimg, lang)
    gt_corpus = norm("".join(gt_lines))
    baked = ghost = 0.0
    for l in residual:
        n = norm(l)
        if len(n) < 2 or match_ratio(n, gt_corpus) < 0.8:
            continue  # OCR noise, or text that is not in the ground truth
        baked += len(n)
        if match_ratio(n, native_corpus) >= 0.8:
            ghost += len(n)
    res["text_baked"] = round(min(baked / total, 1.0), 4)
    res["ghost_text"] = round(min(ghost / total, 1.0), 4)
    res["lines"] = per_line
    res["residual_ocr"] = residual
    return res


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("page")
    ap.add_argument("pptx")
    ap.add_argument("gt")
    ap.add_argument("--lang", default="eng")
    ap.add_argument("--work")
    ap.add_argument("--json")
    a = ap.parse_args()
    r = score(Path(a.page), Path(a.pptx), Path(a.gt), a.lang, Path(a.work) if a.work else None)
    s = json.dumps(r, ensure_ascii=False, indent=1)
    if a.json:
        Path(a.json).write_text(s, encoding="utf-8")
    print(json.dumps({k: r.get(k) for k in ("opens", "ssim", "text_editable", "text_baked", "ghost_text")}
                     | {k: r.get("native", {}).get(k) for k in ("objects", "tables", "charts", "full_slide_picture")}))


if __name__ == "__main__":
    main()
