#!/usr/bin/env python3
"""Stamp one version on every script a page loads, so browsers never mix old and new files.

The site's host lets browsers keep each file for a while. Without this, a browser
can run a new page script against an old copy of a module it imports, and the page
stays empty. Run it before every push that changes anything under js/:

    python3 tools/bump-version.py            # version = now, e.g. 20261221.1705
    python3 tools/bump-version.py 20261221b  # or a version of your choice

For each page it sets ?v=<version> on the page's own module scripts and writes an
import map that gives every js/*.js module the same ?v=<version>, so imports
between modules (which carry no version themselves) fetch the matching copy.
"""
import datetime
import json
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
version = sys.argv[1] if len(sys.argv) > 1 else datetime.datetime.now().strftime("%Y%m%d.%H%M")
if not re.fullmatch(r"[0-9A-Za-z._-]+", version):
    sys.exit("Use only letters, digits, dots, dashes and underscores in the version.")

tracked = subprocess.run(["git", "ls-files"], cwd=ROOT, capture_output=True, text=True, check=True).stdout.split()
pages = [f for f in tracked if f.endswith(".html") and not f.startswith("pitch/")]
modules = sorted(f for f in tracked if re.fullmatch(r"js/[^/]+\.js", f))

MODULE_TAG = re.compile(r'(<script type="module" src=")([^"?]+\.js)(?:\?v=[^"]*)?(">)')
IMPORT_MAP = re.compile(r'\n?[ \t]*<script type="importmap">.*?</script>', re.S)

changed = 0
for page in pages:
    path = os.path.join(ROOT, page)
    with open(path, encoding="utf-8") as f:
        html = f.read()
    if not MODULE_TAG.search(html):
        continue
    up = os.path.relpath(ROOT, os.path.dirname(path)).replace(os.sep, "/")
    # A key must start with ./ or ../ to be read as a path, not a package name.
    prefix = "./" if up == "." else f"{up}/"
    imports = {f"{prefix}{m}": f"{prefix}{m}?v={version}" for m in modules}
    block = '<script type="importmap">\n' + json.dumps({"imports": imports}, indent=2) + "\n  </script>"

    new = IMPORT_MAP.sub("", html)
    new = MODULE_TAG.sub(lambda m: f"{m.group(1)}{m.group(2)}?v={version}{m.group(3)}", new)
    first = MODULE_TAG.search(new)
    line_start = new.rfind("\n", 0, first.start()) + 1
    indent = new[line_start:first.start()]
    new = new[:line_start] + indent + block.replace("\n", "\n" + indent).replace("\n" + indent + "  </script>", "\n" + indent + "</script>") + "\n" + new[line_start:]
    if new != html:
        with open(path, "w", encoding="utf-8") as f:
            f.write(new)
        changed += 1
        print(f"  {page}")

print(f"Version {version} set on {changed} page(s).")
