# image-to-pptx-bench

A benchmark for tools that turn a slide **image** (or an image-only PDF page) into an **editable PowerPoint**
slide: 61 openly licensed pages, ground-truth text for each, scoring scripts, and the results of the tools we
could run.

**Who made it, and the conflict of interest.** This benchmark is made by [LayerUndo](https://layerundo.com),
which sells one of the tools tested here. We chose the pages, wrote the metrics and ran the tools, so read the
results with that in mind. To limit the bias: the pages come from public sources we did not make (except the 10
AI-generated slides, which we made and label as such), the scoring uses components LayerUndo does not use for its
own output (Tesseract for reading text), LayerUndo's failures and weak categories are reported like everyone
else's, and everything needed to rerun or check the numbers is in this repository.

Other tools tested on 2026-12-21, LayerUndo again on 2026-12-24. Results: [results/README.md](results/README.md).

**Correction, 2026-12-24:** *Objects / page* counted the text boxes of DeckEdit and CopySlides as shapes. Recounted
from the same files: DeckEdit 0 (was 14.5), CopySlides 6 (was 17). No other number changed.

**LayerUndo rerun, 2026-12-24.** LayerUndo's row is from engine 4295a53; the first run (c5a84f6) scored 57 of 61
pages, 0.91 text editable, 2 of 14 charts; an earlier rerun the same day (22e9bcd) had 8 of 14 tables. Read the change with two things in mind:

- The new engine was developed with these 61 pages at hand, so they are no longer unseen for LayerUndo. The other
  tools' files are those of 2026-12-21; they may have improved since.
- The scorer now also counts what a native chart writes itself: the numbers on its axes, and values the way its labels
  format them (205k, 28%). The rule is the same for every tool, and every tool was scored again with it, but only
  LayerUndo builds native charts, so only its row moves: 0.99 instead of 0.98 with the old rule.

## Results

All 61 pages (tools with a small free tier ran only some of them; their "Pages" column says how many — compare
them in the per-subset tables in [results/README.md](results/README.md), not here):

| Tool | Pages ok / run | Text editable ↑ | Text baked ↓ | Ghost text ↓ | SSIM ↑ | Objects / page | Native tables | Native charts |
|---|---|---|---|---|---|---|---|---|
| 2pptx-oss | 61 / 61 | 0.99 | 0.00 | 0.00 | 0.82 | 0 | 0/14 | 0/14 |
| 2pptx-web | 16 / 16 | 0.97 | 0.00 | 0.00 | 0.84 | 0 | 0/5 | 0/4 |
| copyslides | 1 / 1 | 1.00 | 0.00 | 0.00 | 0.87 | 6 | 0/0 | 0/0 |
| deckedit | 15 / 15 | 0.80 | 0.14 | 0.01 | 0.83 | 0 | 0/4 | 0/3 |
| editableppt | 2 / 2 | 0.99 | 0.00 | 0.00 | 0.80 | 9 | 0/0 | 0/0 |
| gptsci | 4 / 4 | 1.00 | 0.00 | 0.00 | 0.66 | 11.80 | 2/2 | 0/0 |
| layerundo | 61 / 61 | 0.99 | 0.00 | 0.00 | 0.85 | 9.70 | 14/14 | 10/14 |
| picture-only | 61 / 61 | 0.00 | 0.83 | 0.00 | 0.97 | 0 | 0/14 | 0/14 |

**The 15 pages DeckEdit was run on** (same pages for every row):

Pages: `nasa-burstcube-title`, `cdc-vitalsigns-sepsis`, `epa-sensors-thresholds-table`, `zht-ey-2026jan-p12`, `ko-zenodo-openalex-p5`, `ai-en-title-illus`, `ai-en-cards-icons`, `ai-en-table`, `ai-en-bar-chart`, `ai-en-line-chart`, `ai-en-infographic`, `ai-en-sketch`, `ai-zh-cards`, `ai-zh-table`, `ai-zh-chart`

| Tool | Pages ok / run | Text editable ↑ | Text baked ↓ | Ghost text ↓ | SSIM ↑ | Objects / page | Native tables | Native charts |
|---|---|---|---|---|---|---|---|---|
| 2pptx-oss | 15 / 15 | 0.97 | 0.00 | 0.00 | 0.83 | 0 | 0/4 | 0/3 |
| deckedit | 15 / 15 | 0.80 | 0.14 | 0.01 | 0.83 | 0 | 0/4 | 0/3 |
| layerundo | 15 / 15 | 0.99 | 0.00 | 0.00 | 0.85 | 8 | 4/4 | 3/3 |
| picture-only | 15 / 15 | 0.00 | 0.81 | 0.00 | 0.96 | 0 | 0/4 | 0/3 |

What the columns mean (details in [METRICS.md](METRICS.md)):

- **Text editable**: share of the page's text that ended up as real, editable text (text boxes, table cells).
- **Text baked**: share of the page's text still visible in pictures once all editable text is removed: text
  you cannot edit, or an old copy left under a text box.
- **Ghost text**: the part of *baked* that also exists as editable text (the same words twice).
- **SSIM**: how close the slide looks to the original page (1 = identical). A slide that is just the page as one
  picture scores high here and 0 on everything else; the `picture-only` row shows that baseline.
- **Objects / page**: pictures, shapes and tables you can move on their own (a full-slide background not counted).
- **Native tables / charts**: pages where a real PowerPoint table or chart was built, out of the pages that have one.

## What we see

These are our reading of the numbers and of the side-by-side images in `samples/compare/`. Small free tiers
mean several tools were tried on 1–17 pages only; treat those rows as anecdotes.

- **Text is mostly solved.** All tools except DeckEdit made 97–100 % of the page's text editable and left almost
  none of it readable in pictures (DeckEdit: 80 % editable, 14 % left in pictures, on its 15 pages). Over all 61 pages
  LayerUndo and the open-source 2pptx are level (0.99).
- **Where the tools differ is everything else.** The 2pptx tools and DeckEdit keep everything except text as one
  background picture (0 movable objects, no native tables). LayerUndo, EditablePPT, CopySlides and
  Edit in PPT split out pictures and shapes (6–12 objects per page). Native tables: LayerUndo 14 of 14 table
  pages, Edit in PPT 2 of 2; the others 0. Native charts: LayerUndo 10 of 14 chart pages; nobody else.
- **SSIM is close for everyone (0.80–0.87)** except Edit in PPT (0.66 on 4 pages: it re-lays the page out on a
  template), and all are well below the picture-only baseline (0.97), which edits nothing.
- **DeckEdit** runs in the browser on WebGPU; on our machine (no GPU) it took ~8 minutes a page and could not
  finish 5 of the 20 pages we gave it. On the 15 it finished, 14 % of the text stayed in pictures.

### Where LayerUndo is weak

- **Panels that touch.** On `zht-ey-2026jan-p12` two of them became one shape, and part of a dashed border is missing.
- **Dense Japanese pages.** Nearly all the text is there, but one line runs across the page over others
  (`ja-meti-shinkijiku-p3`, SSIM 0.62). The open-source 2pptx keeps slightly more of the text on five of the six
  Japanese pages.
- **Tables have small faults.** *Native tables* counts pages with a table, not whether every cell is right. On the scans a
  few characters are misread (`scan-naca-x4-typed-table`: 0010-64 came back as 79-0100), the sideways page number became a "6"
  (`scan-csti-1988-budget-table`), and in `ja-digital-budget-p2` three letters of the last row stayed in the picture.
  The two long tables on `census-housing-costs-2025` (counted as a chart page) are still separate text boxes, and a 1969
  bar chart became a table.
- **Four of 14 chart pages have no native chart**: bars above and below zero, a 3-D pie, and two small charts on dense
  government slides. On `eia-electricity-generation-change` the bars came back as loose shapes with pieces missing.
  *Native charts* counts pages with at least one chart: on `census-disability-across-us` four of six were rebuilt.
- **Values are not scored.** Where a chart has no printed numbers, its values are measured from the picture.
- **Styling**: italics, underlines and bold inside a line are often lost. Ghost text is 1 % or more on
  3 pages, and the metric misses fainter traces.

## Tools

| Tool (as it names itself) | Row | How it was run on 2026-12-21 | Pages | Version |
|---|---|---|---|---|
| LayerUndo | `layerundo` | LayerUndo's engine container, the same image the site and its API use (`scripts/runners/layerundo.py --engine`), on 2026-12-24 | 61 | engine 4295a53 |
| editable-ppt-2pptx (2pptx, open source, MIT) | `2pptx-oss` | default mode, CPU, no API keys, in Docker (`docker/2pptx-oss/`) | 61 | e1b0edf |
| 2pptx | `2pptx-web` | 2pptx.com, signed in, **Standard** mode (free; the site's default, Full-element, is paid after 2 trial pages). Free cap: 20 files a day; 3 of our 20 went to testing the flow, and one page (`zht-ey-2026jan-p12`) was re-cut after the run and not redone | 16 | web build 20261220 |
| DeckEdit | `deckedit` | deckedit.com, no account, default .pptx conversion, headless Chromium with software WebGPU. 5 of 20 pages stalled (no GPU here) and are counted as not run | 15 | 3.75.0 |
| Edit in PPT (GPTSci) | `gptsci` | ppt.gptsci.com, signed in, defaults (Standard model). 5 free credits a month; one was lost to a runner error | 4 | – |
| EditablePPT | `editableppt` | editableppt.com, signed in, **Standard** mode (default Advanced costs 80 of the 100 sign-up credits) | 2 | – |
| CopySlides | `copyslides` | copyslides.com, signed in, default Pro mode (2 credits; 3 free credits at sign-up) | 1 | – |
| picture-only | `picture-only` | baseline: the page as one picture (`scripts/runners/picture_only.py`) | 61 | – |

Not tested: **Image2PPT** (sign-in shows an interactive Cloudflare check; we don't automate past CAPTCHAs),
**Codia NoteSlide** (its terms forbid automated extraction outside its paid API and benchmarking against
competing models), **Smallpdf, iLovePDF, PDF24** (OCR is paid, or the terms forbid automated use),
**Adobe Acrobat** (its free PDF Services API needs a developer account we did not set up). All tools were used on
free tiers only, through their normal web interface; we paid nothing.

Pages were run in the same priority order on every limited tool, so their pages overlap.


## Corpus

61 pages, one slide each, in `corpus/pages/` (PDF pages rendered 1920 px wide, images as published):

| Category | Pages | What |
|---|---|---|
| conventional | 12 | slide decks: title, bullets, diagrams, code, photos, dark backgrounds (NASA, EPA, Zenodo CC BY decks) |
| scanned | 6 | scanned viewgraphs and charts from 1950–1994, a typewritten table |
| infographic | 6 | CDC, Census Bureau, NWS, USGS |
| table | 7 | slide tables, statistical tables, a paper's booktabs table |
| chart | 7 | bar, stacked, diverging, pie and small-multiple charts |
| non-english | 13 | Japanese (6), Chinese (2 traditional, 1 simplified), French, German, Spanish, Korean |
| ai-generated | 10 | slides we generated with an image model (xAI grok-imagine-image-2.0) from the prompts in `corpus/ai/prompts.json`: 7 English, 3 Chinese |

Every page's source URL, licence, licence evidence and required credit are in `corpus/manifest.json` and
[corpus/SOURCES.md](corpus/SOURCES.md). Licences: US federal public domain (32), CC BY 4.0 (10 + our 10 AI
pages), Japan PDL 1.0 (6), Taiwan OGDL 1.0 (2), CC0 (1). Two Taiwan pages had the government emblem cropped
out (recorded in the manifest), and two photos of projected conference slides were dropped before publication
because the slide text belongs to the speakers. No page comes from a converter's own
showcase, and no user file is included.

Ground truth (`corpus/gt/<id>.txt`): the PDF's text layer for born-digital pages; for scans, photos, image
infographics and AI slides, a Tesseract draft corrected line by line against the image. Corrections are welcome.

## Rerun it

Requirements: Docker, Python 3.10+.

```bash
docker build -t i2p-bench-score docker/                       # LibreOffice, Tesseract, fonts, Python deps
docker run --rm -v "$PWD:/bench" -w /bench i2p-bench-score python -I scripts/build_corpus.py --check

# put each tool's output at outputs/<tool>/<page id>.pptx (one slide per page), then
docker run --rm -v "$PWD:/bench" -w /bench i2p-bench-score python -I scripts/score_all.py <tool>
docker run --rm -v "$PWD:/bench" -w /bench i2p-bench-score python -I scripts/summarize.py
```

Runners used here:

- `scripts/runners/layerundo.py --api` (needs `LAYERUNDO_API_KEY`, 1 credit per page) or `--engine URL`
  (LayerUndo's engine container; the published LayerUndo numbers were made this way, engine version in
  `outputs/layerundo/run-log.json`).
- `scripts/runners/2pptx_oss.py` after `docker build -t i2p-bench-2pptx-oss docker/2pptx-oss/`.
- `scripts/runners/deckedit.mjs`, `2pptx_web.mjs`, `editableppt_web.mjs`, `gptsci_web.mjs`, `copyslides_web.mjs`:
  Playwright drivers for the web interfaces (`PLAYWRIGHT_MODULE` = your Playwright install; the signed-in ones
  read a saved Playwright session from `STATE`). Web interfaces change, so expect to adjust selectors.
- `scripts/runners/picture_only.py` (the baseline).

The converted .pptx files we scored are attached to the releases (`outputs-2026-12-21.zip`; LayerUndo's of the latest rerun: `layerundo-2026-12-24b.zip`); `samples/` has a
side-by-side image per tool and page (page | rendered output | output with editable text removed).

To add a tool, convert every file in `corpus/pages/` with its default settings, save the results under
`outputs/<tool>/`, score, and open a pull request with the outputs and a note on how they were made.

## Related

[awesome-image-to-pptx](https://github.com/itsyujay/awesome-image-to-pptx) (a list of tools in this space) and [layerundo-mcp](https://github.com/itsyujay/layerundo-mcp) (LayerUndo's MCP server and API examples).

## Licence

Code: MIT ([LICENSE](LICENSE)). Ground truth, manifest, results, samples, our AI-generated pages and docs:
CC BY 4.0 ([LICENSE-annotations.md](LICENSE-annotations.md)). Corpus pages: their own licences
([corpus/SOURCES.md](corpus/SOURCES.md)).
