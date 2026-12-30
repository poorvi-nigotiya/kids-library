"""Build a single Pages artifact from main (production) and staging.

Only the public HTML is copied. API endpoints are injected at build time
from environment variables. Do not log the endpoint values.
"""
from pathlib import Path
import json
import os
import re
import sys

URL = re.compile(r"https://script\.google\.com/(?:macros/s|a/macros/[^/]+/s)/[A-Za-z0-9_-]+/exec")
ASSIGNMENT = re.compile(r"^(\s*const API_URL\s*=\s*)(?:'[^'\n]*'|\"[^\"\n]*\")\s*;", re.MULTILINE)

def get_url(name):
    value = os.environ.get(name, "").strip()
    if not URL.fullmatch(value):
        raise SystemExit(f"{name} is missing or is not a valid Apps Script /exec URL.")
    return value

def render(source, destination, url, staging=False):
    html = source.read_text(encoding="utf-8")
    html, count = ASSIGNMENT.subn(lambda m: m.group(1) + json.dumps(url) + ";", html)
    if count != 1:
        raise SystemExit(f"Expected one API_URL assignment in {source.name}; found {count}.")
    if staging:
        # A path is not a separate browser origin, so use a distinct login key.
        html = html.replace("'library-user'", "'library-user-staging'")
        html = html.replace('"library-user"', '"library-user-staging"')
        html = html.replace("<title>", "<title>[STAGING] ", 1)
        html = html.replace('<body>', '<body>\n<p role="status" style="text-align:center;background:#fff0b8;padding:8px;border-radius:8px;font-weight:600">STAGING · Test library only</p>', 1)
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(html, encoding="utf-8")

def main():
    if len(sys.argv) != 4:
        raise SystemExit("Usage: build_pages.py MAIN_DIR STAGING_DIR OUTPUT_DIR")
    production = get_url("PRODUCTION_API_URL")
    staging = get_url("STAGING_API_URL")
    if production == staging:
        raise SystemExit("Production and staging must use different Apps Script deployments.")
    main_dir, stage_dir, output = map(Path, sys.argv[1:])
    render(main_dir / "index.html", output / "index.html", production)
    render(stage_dir / "index.html", output / "staging" / "index.html", staging, staging=True)
    (output / ".nojekyll").touch()
    print("Production and staging pages built successfully.")

if __name__ == "__main__":
    main()
