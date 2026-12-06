"""The ERATV snapshot the map loads (format version 3).

Format 3 (vs 2): registrations keep `codes` (labels of the route-check parameters) and carry `cm`, their
certificate references matched to ERADIS: [[index in certs, index in the top-level `eradis` list], …].
`eradis` rows: [kind, ident, title, issued, valid, state, url, bodies].
"""
import gzip
import json
import os
import tempfile

FORMAT = 3
ERADIS_COLS = ["kind", "ident", "title", "issued", "valid", "state", "url", "bodies"]


def compact(proj, meta, eradis_docs):
    """Intern long texts (restrictions, notes) shared between registrations; attach the matched ERADIS documents."""
    index, texts = {}, []

    def ix(t):
        if not t:
            return -1
        if t not in index:
            index[t] = len(texts)
            texts.append(t)
        return index[t]

    regs = []
    for r in proj["regs"]:
        r = {k: v for k, v in r.items() if k != "cm" or v}
        r["restr"] = [[x["cfg"], ix(x["t"])] for x in r["restr"]]
        r["note"] = ix(r["note"])
        hist = []
        for h in r["hist"]:
            h = dict(h)
            if "restr" in h:
                h["restr"] = [[x["cfg"], ix(x["t"])] for x in h["restr"]]
            if "note" in h:
                h["note"] = ix(h["note"])
            hist.append(h)
        r["hist"] = hist
        regs.append(r)
    eradis = [[d[c] for c in ERADIS_COLS] for d in eradis_docs]
    return {"format": FORMAT, **meta, "params": proj["params"], "texts": texts, "eradis": eradis, "regs": regs}


def write_gz(obj, path):
    """Deterministic gzip (mtime=0): an unchanged register gives identical bytes, so publish can skip it."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    data = json.dumps(obj, ensure_ascii=False, separators=(",", ":"), sort_keys=False).encode("utf-8")
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path), suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(gzip.compress(data, compresslevel=9, mtime=0))
        os.chmod(tmp, 0o644)
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)
    return os.path.getsize(path)
