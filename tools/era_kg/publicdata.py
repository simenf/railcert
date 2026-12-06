"""The map's ERA data as static files: the layout of the public R2 bucket (data.rail.simenf.com).

    latest.json                       pointer to the current version (written last, cached 5 min)
    v/<version>/eratv.json.gz         ERATV snapshot incl. matched ERADIS documents (snapshot.py, format 3)
    v/<version>/rinf/<ISO3>.json.gz   RINF sections of line of one country, loaded when "Where it can run" opens

A version folder is never changed after upload (cached forever), so the map never mixes two runs.
The local edition of the map cannot fetch files from disk, so write_local() also writes each file as a small
script (99_Reference_Map/era-data/*.js) that the page loads with a <script> tag, which works offline.
"""
import base64
import collections
import datetime as dt
import gzip
import hashlib
import json
import os
import shutil
import tempfile

from .tables import cert_candidates

FORMAT = 1
SECTION_COLS = ["id", "label", "im", "length_km", "op_start", "op_end", "gauges", "gaugings", "energy", "tds", "etcs",
                "cpw", "max_speed"]  # keep in sync with SECTION_COLS in tools/era_compat.js
HISTORY = 7  # versions kept in the bucket (the current one plus six older ones)


def match_certs(proj, eradis_rows):
    """Match each registration's free-text certificate references to ERADIS documents by normalised identifier.
    Sets r["cm"] = [[cert index, doc index], …] and returns the matched documents (doc index → that list)."""
    by_norm = collections.defaultdict(list)
    for i, d in enumerate(eradis_rows):
        by_norm[d["norm"]].append(i)
    out_index, docs = {}, []
    for r in proj["regs"]:
        cm = []
        for ci, raw in enumerate(r.get("certs", [])):
            seen = set()
            for n in cert_candidates(raw):
                for di in by_norm.get(n, ()):
                    if di in seen:
                        continue
                    seen.add(di)
                    if di not in out_index:
                        out_index[di] = len(docs)
                        docs.append(eradis_rows[di])
                    cm.append([ci, out_index[di]])
        r["cm"] = cm
    return docs


def gz_bytes(obj):
    data = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    return gzip.compress(data, compresslevel=9, mtime=0)


def sha(b):
    return hashlib.sha256(b).hexdigest()


def rinf_by_country(rows):
    by = collections.defaultdict(list)
    for r in rows:
        if r.get("country"):
            by[r["country"]].append([r[c] for c in SECTION_COLS])
    return dict(sorted(by.items()))


def build_files(eratv_obj, rinf_rows, rinf_meta):
    """(name without .json.gz → gzip bytes, [{"c": ISO3, "n": sections}] for latest.json)."""
    files, countries = {"eratv": gz_bytes(eratv_obj)}, []
    for c, sections in rinf_by_country(rinf_rows or []).items():
        files[f"rinf/{c}"] = gz_bytes({"format": FORMAT, "country": c, **(rinf_meta or {}), "cols": SECTION_COLS,
                                       "sections": sections})
        countries.append({"c": c, "n": len(sections)})
    return files, countries


def write_version(out_dir, files, meta, previous=None):
    """Write v/<version>/… and latest.json under out_dir (the bucket's layout). Returns the new latest dict.
    The version id is the date plus a hash of the content, so identical data keeps the same id."""
    digest = sha(b"".join(sha(files[k]).encode() for k in sorted(files)))[:10]
    day = dt.datetime.now(dt.timezone.utc).date().isoformat()
    if previous and previous.get("version", "").endswith(digest):
        version = previous["version"]  # unchanged: keep the same version folder
    else:
        version = f"{day}-{digest}"
    base = f"v/{version}/"
    for name, data in files.items():
        path = os.path.join(out_dir, base, name + ".json.gz")
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "wb") as f:
            f.write(data)
    hist = [h for h in (previous or {}).get("history", []) if h["version"] != version]
    latest = {
        "format": FORMAT, "version": version, "base": base,
        "publishedAt": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        **meta,
        "files": {name: {"bytes": len(data), "sha256": sha(data)} for name, data in sorted(files.items())},
        "history": [{"version": version, "files": sorted(files)}] + hist[:HISTORY - 1],
    }
    write_json(os.path.join(out_dir, "latest.json"), latest)
    return latest


def write_json(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path), suffix=".tmp")
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)
    os.replace(tmp, path)


def read_json(path):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def write_local(public_dir, map_dir):
    """99_Reference_Map/era-data/: the current version as <script> files for the offline local edition.
    index.js sets ERA_DATA.latest; eratv.js and rinf/<C>.js each set ERA_DATA[name] = base64 of the gzip."""
    latest = read_json(os.path.join(public_dir, "latest.json"))
    if not latest:
        raise SystemExit(f"No ERA data in {public_dir}; run tools/era_data_fetch.py or tools/era_mirror.py build first.")
    out = os.path.join(map_dir, "era-data")
    shutil.rmtree(out, ignore_errors=True)
    head = "window.ERA_DATA=window.ERA_DATA||{};"
    for name in latest["files"]:
        with open(os.path.join(public_dir, latest["base"], name + ".json.gz"), "rb") as f:
            b64 = base64.b64encode(f.read()).decode("ascii")
        path = os.path.join(out, name + ".js")
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="ascii") as f:
            f.write(f"{head}ERA_DATA[{json.dumps(name)}]={json.dumps(b64)};\n")
    small = {k: v for k, v in latest.items() if k != "history"}
    with open(os.path.join(out, "index.js"), "w", encoding="utf-8") as f:
        f.write(f"{head}ERA_DATA.latest={json.dumps(small, ensure_ascii=False)};\n")
    return out, latest


def eratv_count(gz_path):
    """Graph registrations in an ERATV snapshot file (for the shrink guard)."""
    try:
        with gzip.open(gz_path, "rt", encoding="utf-8") as f:
            return sum(1 for r in json.load(f).get("regs", []) if r.get("src") != "site")
    except (OSError, ValueError):
        return 0
