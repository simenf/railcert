"""The ERATV snapshot embedded in / served next to the map (format version 2)."""
import gzip
import json
import os
import tempfile

FORMAT = 2


def compact(proj, meta):
    """Strip D1-only fields and intern long texts (restrictions, notes) shared between registrations."""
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
        r = {k: v for k, v in r.items() if k != "codes"}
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
    return {"format": FORMAT, **meta, "params": proj["params"], "texts": texts, "regs": regs}


def write_gz(obj, path):
    """Deterministic gzip (mtime=0) so an unchanged register produces identical bytes and no commit."""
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
