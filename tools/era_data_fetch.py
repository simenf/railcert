#!/usr/bin/env python3
"""Download the current ERA data set (ERATV + RINF) for the local, offline edition of the map.

    python3 tools/era_data_fetch.py              # from https://data.rail.simenf.com (or $ERA_PUBLIC_URL)
    python3 tools/era_data_fetch.py --no-download   # reuse build/era/public (e.g. after era_mirror.py build)

Writes 99_Reference_Map/era-data/ (git-ignored): index.js, eratv.js and rinf/<ISO3>.js, which
reference_map.html loads with <script> tags, so the ERATV tab works without a network.
The nightly job (tools/era_mirror.py) publishes the data; nothing here is committed.
"""
import argparse
import hashlib
import json
import os
import sys
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)

from era_kg import dump, publicdata  # noqa: E402

PUBLIC_URL = os.environ.get("ERA_PUBLIC_URL", "https://data.rail.simenf.com").rstrip("/")


def get(url):
    # Cloudflare blocks Python's default user agent on this domain
    req = urllib.request.Request(url, headers={"User-Agent": dump.USER_AGENT})
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.read()


def download(dest):
    latest = json.loads(get(f"{PUBLIC_URL}/latest.json"))
    for name, info in latest["files"].items():
        path = os.path.join(dest, latest["base"], name + ".json.gz")
        if os.path.exists(path) and hashlib.sha256(open(path, "rb").read()).hexdigest() == info["sha256"]:
            continue
        data = get(f"{PUBLIC_URL}/{latest['base']}{name}.json.gz")
        if hashlib.sha256(data).hexdigest() != info["sha256"]:
            raise SystemExit(f"{name}: checksum mismatch; try again later")
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "wb") as f:
            f.write(data)
    publicdata.write_json(os.path.join(dest, "latest.json"), latest)
    return latest


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--no-download", action="store_true", help="use the data already in build/era/public")
    ap.add_argument("--public", default=os.path.join(ROOT, "build", "era", "public"))
    args = ap.parse_args()
    if not args.no_download:
        latest = download(args.public)
        print(f"Downloaded ERA data version {latest['version']} from {PUBLIC_URL}")
    out, latest = publicdata.write_local(args.public, os.path.join(ROOT, "99_Reference_Map"))
    print(f"Wrote {os.path.relpath(out, ROOT)}/ ({len(latest['files'])} files, version {latest['version']})")


if __name__ == "__main__":
    main()
