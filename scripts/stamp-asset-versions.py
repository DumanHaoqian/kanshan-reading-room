"""Stamp ?v=<content hash> on the local scripts and stylesheets of index.html and home.html.

The server lets browsers keep any file asked for with ?v= for a week without asking
again, so the version must change whenever the file does. Run this after editing a
script or stylesheet:

    python scripts/stamp-asset-versions.py          # rewrite the pages
    python scripts/stamp-asset-versions.py --check  # exit 1 if a page is out of date
"""

import argparse
import hashlib
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
PAGES = ("index.html", "home.html")
REFERENCE = re.compile(r'((?:src|href)=")((?:src|data|assets)/[\w./-]+\.(?:js|css))(?:\?v=[\w.-]*)?(")')


def version(path):
    # Line endings differ between Windows and Linux checkouts; the stamp must not.
    return hashlib.sha256(path.read_bytes().replace(b"\r\n", b"\n")).hexdigest()[:8]


def stamped(markup):
    def stamp(match):
        target = ROOT / match.group(2)
        if not target.is_file():
            return match.group(0)
        return f"{match.group(1)}{match.group(2)}?v={version(target)}{match.group(3)}"
    return REFERENCE.sub(stamp, markup)


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--check", action="store_true", help="only report pages that need stamping")
    args = parser.parse_args()
    stale = []
    for name in PAGES:
        page = ROOT / name
        markup = page.read_text(encoding="utf-8")
        fresh = stamped(markup)
        if fresh != markup:
            stale.append(name)
            if not args.check:
                page.write_text(fresh, encoding="utf-8", newline="\n")
    if args.check and stale:
        print("out of date: " + ", ".join(stale) + " (run python scripts/stamp-asset-versions.py)")
        return 1
    print(("stamped: " + ", ".join(stale)) if stale else "all versions current")
    return 0


if __name__ == "__main__":
    sys.exit(main())
