"""Write corpus/SOURCES.md (source, licence and credit of every page) from corpus/manifest.json."""
import json
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def main():
    man = json.loads((ROOT / "corpus" / "manifest.json").read_text(encoding="utf-8"))
    lic = Counter(e["licence"] for e in man)
    md = ["# Corpus sources and licences", "",
          f"{len(man)} pages. Licences: " + ", ".join(f"{k} ({v})" for k, v in lic.most_common()) + ".", "",
          "Each page keeps its own licence. PD-USGov: work of the US federal government, public domain in the US "
          "(17 U.S.C. 105). JP-PDL-1.0: Japan's Public Data License 1.0, compatible with CC BY 4.0. "
          "TW-OGDL-1.0: Taiwan's Open Government Data License 1.0, compatible with CC BY 4.0. "
          "Logos and emblems that appear on some pages remain their owners' marks; they are reproduced only as "
          "part of the page and are not covered by the licences above.", "",
          "Notes on the basis:", "",
          "- Japan (JP-PDL-1.0): the ministries' sites (Digital Agency, MIC, METI) apply the Public Data License "
          "1.0 to their content unless marked otherwise; PDL 1.0 replaced the Government Standard Terms of Use 2.0 "
          "in July 2024 and states in §1.7 that it is compatible with CC BY 4.0.",
          "- US Census Bureau (PD-USGov): works of federal employees are public domain (17 U.S.C. 105). For the "
          "Census graphics, the Bureau's statement that its materials are in the public domain comes from a "
          "help-desk answer, not a formal policy page.",
          "- Taiwan (TW-OGDL-1.0): the Executive Yuan emblem is excluded from the licence, so it was cropped out "
          "of both pages (see Changes).",
          "- Two photos of projected conference slides were removed before publication: the photos were CC BY, "
          "but the slide text belongs to the speakers.", "",
          "| Page | Category | Title | Publisher | Licence | Credit |", "|---|---|---|---|---|---|"]
    for e in man:
        src = f"[{e['title']}]({e['source_url']})" if e.get("source_url") else e["title"]
        page = f" p. {e['page']}" if e.get("page") else ""
        cell = lambda s: str(s).replace("|", "\\|").replace("\n", " ")  # noqa: E731
        md.append(f"| `{e['id']}` | {e['category']} | {cell(src)}{page} | {cell(e['publisher'])} | {e['licence']} | "
                  f"{cell(e['attribution'])} |")
    crops = [e for e in man if e.get("crop")]
    if crops:
        md += ["", "## Changes to source pages", ""]
        md += [f"- `{e['id']}`: crop {e['crop']} (left, top, right, bottom, px of the 1920 px render). {e['crop_note']}"
               for e in crops]
    md += ["", "Licence evidence for every page (where the licence was read) is in `licence_evidence` in "
           "`corpus/manifest.json`.", ""]
    (ROOT / "corpus" / "SOURCES.md").write_text("\n".join(md), encoding="utf-8")


if __name__ == "__main__":
    main()
