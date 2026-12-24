# Metrics

Every tool gets the same page image and returns a .pptx. Each .pptx is opened with python-pptx and rendered with
LibreOffice Impress (in `docker/Dockerfile`, the same fonts for every tool). Only slide 1 is scored. The code is
`scripts/score.py`.

| Metric | What it measures | Better |
|---|---|---|
| **opens** | The file parses and LibreOffice renders it. A page with no file, or a file that does not open, counts as failed. | yes |
| **SSIM** | How close the rendered slide looks to the page: grayscale structural similarity, both at 1280 px wide. A slide that is only the page as a picture scores highest, so read it next to the text metrics. | higher |
| **Text editable** | Share of the page's text (ground truth, `corpus/gt/<id>.txt`) that is in native, editable text: text boxes, table cells, and what a native chart writes: title, names, values (as its labels format them) and axis numbers. A ground-truth line counts if it is at least 80 % similar to one stretch of the native text (spaces, bullets and case ignored; rapidfuzz partial_ratio), weighted by its length. If the whole line is not found, its space-separated parts are looked up one by one, so a table row split into cells still counts. | higher |
| **Text baked** | Share of the page's text that is still readable after all native text is emptied and native charts are removed: text that stayed in a picture. Either it cannot be edited, or it is a copy left under a text box. Read with Tesseract. | lower |
| **Ghost text** | The part of *text baked* that is also present as native text: the same words twice, one editable copy and one painted underneath. Moving or editing the text box reveals the old text. | lower |
| **Objects / page** | Pictures (not counting one full-slide background), shapes, lines and tables: things a user can select, move or restyle on their own. Text boxes are not counted, nor is a plain rectangle covering the whole slide. More is not always better, but 0 means nothing besides text can be moved. | context |
| **Native tables** | Pages where the tool built a real PowerPoint table (counted on pages tagged as tables). | higher |
| **Native charts** | Real PowerPoint charts with data (counted on pages tagged as charts). | higher |
| **Full-slide picture** | The slide has a picture covering ≥ 90 % of it (a cleaned background, or the original page). Most tools use one; it is reported for context. | — |

## Ground truth

- Born-digital PDF pages: the PDF's own text layer, line by line (`pdftotext -bbox-layout`).
- Scans, photos, infographics and AI-generated pages: Tesseract as a draft, then every line checked against the
  page image and corrected by hand. Text inside photos or screenshots on a slide may be left out.
- `gt_method` in `corpus/manifest.json` says which applies to each page. Corrections are welcome.

## What the metrics do not cover

- **Fonts and styling.** Font family, weight, colour and size are not scored. LibreOffice substitutes fonts a deck
  names but does not embed; this affects SSIM.
- **Text accuracy inside a box.** A line that is 80 % right counts at 80 %; spelling errors below that threshold
  count as missing.
- **Layout of text boxes.** One box per word and one box per paragraph score the same.
- **Background quality** beyond SSIM: blur, smears where text was removed, and resolution are visible in
  `samples/` but not scored separately.
- **Speed and price.** Listed in the README where known, not scored.
- **PowerPoint itself.** Rendering is LibreOffice's; PowerPoint can differ (line breaks, fonts).

Tesseract and LibreOffice are not used by any tested tool for its own output as far as we know, so the scoring
does not share a component with a converter. LayerUndo uses PP-OCR (RapidOCR) for text and LibreOffice in its
own refine step; this could still favour it where both renderers agree.
- **Text baked is a lower bound.** Tesseract reads about 81 % of the text on the untouched pages (the picture-only baseline), and less on faint or small text, so faint leftovers can go uncounted.
