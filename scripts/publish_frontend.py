#!/usr/bin/env python3
"""Publish the frontend bundle under a content-hashed filename.

Why this exists: the panel's static assets are served with `Cache-Control: public,
max-age=14400` (4h) and Cloudflare caches them at the edge. Editing a bundle *in place*
(numbers filename unchanged) therefore leaves every already-open browser and the edge
serving the old bytes for up to four hours — which looks exactly like "my change was
never deployed".

Running this after any frontend edit renames `public/assets/index-<hash>.js` so the hash
matches the actual content, and rewrites the <script> tag in `public/index.html`. A new
URL is a guaranteed cache miss, so every client picks the new build up on next load.

Usage:
    python3 scripts/publish_frontend.py            # hash the live bundle, rewrite index.html
    python3 scripts/publish_frontend.py --check    # verify the reference is already correct
"""
from __future__ import annotations

import argparse
import hashlib
import re
import shutil
import sys
from pathlib import Path

PUBLIC = Path(__file__).resolve().parent.parent / "public"
ASSETS = PUBLIC / "assets"
INDEX = PUBLIC / "index.html"

# Vite-style names: index-<hash>.js or index-<hash>v10.js
SCRIPT_RE = re.compile(r'(src="/assets/)(index-[A-Za-z0-9_-]+?)(v\d+)?(\.js)(")')


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true",
                    help="report whether index.html already points at a matching-hash bundle")
    args = ap.parse_args()

    html = INDEX.read_text(encoding="utf-8")
    m = SCRIPT_RE.search(html)
    if not m:
        print("ERROR: no /assets/index-*.js <script> tag found in public/index.html")
        return 1

    current_name = f"{m.group(2)}{m.group(3) or ''}{m.group(4)}"
    current = ASSETS / current_name
    if not current.exists():
        print(f"ERROR: referenced bundle missing on disk: {current}")
        return 1

    if m.group(3):
        # Vite-built bundle carries an immutable version suffix (e.g. v10) and Vite content hash.
        if args.check:
            print(f"OK: index.html references Vite bundle {current.name}")
            return 0
        print(f"Nothing to do: Vite bundle {current.name} already content-hashed")
        print(f"Bundle bytes: {current.stat().st_size}")
        return 0

    digest = hashlib.md5(current.read_bytes()).hexdigest()[:8]
    target = ASSETS / f"index-{digest}.js"

    if args.check:
        if current.name == target.name:
            print(f"OK: index.html already references the content-hashed bundle {current.name}")
            return 0
        print(f"STALE: index.html references {current.name}, content hash says {target.name}")
        print("Fix with: python3 scripts/publish_frontend.py")
        return 2

    if target.name != current.name:
        # Copy first, then repoint the HTML, so there is never a window where the
        # page references a file that does not exist yet.
        shutil.copy2(current, target)
        html = html.replace(current_name, target.name, 1)
        INDEX.write_text(html, encoding="utf-8")
        print(f"Published {current.name} -> {target.name}")
        print("index.html updated; clients get a cache miss on next load.")
    else:
        print(f"Nothing to do: bundle already content-hashed as {current.name}")

    print(f"Bundle bytes: {target.stat().st_size}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
