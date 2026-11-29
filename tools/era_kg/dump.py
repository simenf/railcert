"""Download a GraphDB repository as gzip'd N-Triples (explicit statements only).

Large repositories stream slowly as one export (rinf-plus: ~0.6 MB/min), so those are fetched per named graph
in parallel and the gzip members concatenated (a valid gzip file). N-Triples carries no graph names either way.
"""
import concurrent.futures
import gzip
import hashlib
import json
import os
import shutil
import time
import urllib.parse
import urllib.request
import zlib

from .config import endpoint

USER_AGENT = "railcert-era-mirror/1.0 (+https://rail.simenf.com)"
PARALLEL = {"rinf-plus", "ERADIS-KG"}
WORKERS = int(os.environ.get("ERA_DUMP_WORKERS", "4"))


def _stream(url, path, *, timeout):
    """Stream one export into a gzip file. Returns (triples, raw bytes).

    Asks for HTTP gzip: the link from ERA's server is ~1.2 MB/s and N-Triples compresses ~5x, so this is the
    difference between 7k and 31k triples/s. The compressed bytes are written as they arrive (no recompression);
    a streaming decompressor only counts lines.
    """
    req = urllib.request.Request(url, headers={"Accept": "application/n-triples", "Accept-Encoding": "gzip",
                                               "User-Agent": USER_AGENT})
    triples, raw, last = 0, 0, b"\n"
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        if resp.status != 200:
            raise RuntimeError(f"HTTP {resp.status}")
        gzipped = "gzip" in (resp.headers.get("Content-Encoding") or "").lower()
        dec = zlib.decompressobj(16 + zlib.MAX_WBITS) if gzipped else None
        with (open(path, "wb") if gzipped else gzip.open(path, "wb", compresslevel=6)) as out:
            while True:
                chunk = resp.read(1 << 20)
                if not chunk:
                    break
                out.write(chunk)
                data = dec.decompress(chunk) if dec else chunk
                if data:
                    raw += len(data)
                    triples += data.count(b"\n")
                    last = data[-1:]
            if dec:
                tail = dec.flush()
                raw += len(tail)
                triples += tail.count(b"\n")
                last = tail[-1:] or last
                if not dec.eof:
                    raise RuntimeError("truncated gzip stream")
    if raw and last != b"\n":
        triples += 1  # final line without newline; still valid N-Triples for our reader
    return triples, raw


def _retry(fn, what, retries):
    last = None
    for attempt in range(1, retries + 1):
        try:
            return fn()
        except Exception as exc:  # network errors, timeouts, truncated responses
            last = exc
            print(f"  {what}: attempt {attempt} failed: {exc}", flush=True)
            time.sleep(10 * attempt)
    raise RuntimeError(f"{what}: {last}")


def verify_gzip(path):
    """Decompress a (multi-member) gzip file from disk; returns its line count or raises."""
    lines = 0
    with gzip.open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 22), b""):
            lines += block.count(b"\n")
    return lines


def contexts(repo, timeout=120):
    req = urllib.request.Request(f"{endpoint(repo)}/repositories/{repo}/contexts",
                                 headers={"Accept": "application/sparql-results+json", "User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        data = json.load(resp)
    return [b["contextID"]["value"] for b in data["results"]["bindings"]]


def download(repo, out_dir, *, retries=3, timeout=900):
    """Download <repo> to <out_dir>/<repo>.nt.gz. Returns stats. Raises on repeated failure."""
    os.makedirs(out_dir, exist_ok=True)
    path = os.path.join(out_dir, f"{repo}.nt.gz")
    part = path + ".part"
    started = time.time()
    base = f"{endpoint(repo)}/repositories/{repo}/statements"
    try:
        if repo in PARALLEL:
            graphs = _retry(lambda: contexts(repo), f"{repo} contexts", retries)
            # "null" = statements in the default graph (outside any named graph)
            jobs = [("null", f"{base}?infer=false&context=null")] + [
                (g, f"{base}?infer=false&context=" + urllib.parse.quote(f"<{g}>", safe="")) for g in graphs]
            tmp = path + ".parts"
            os.makedirs(tmp, exist_ok=True)

            def one(i_job):
                i, (g, url) = i_job
                p = os.path.join(tmp, f"{i:04d}.nt.gz")
                def fetch():
                    n, raw = _stream(url, p, timeout=timeout)
                    verify_gzip(p)  # what is on disk, not just what arrived
                    return n, raw
                return _retry(fetch, f"{repo} {g}", retries) + (p,)
            results = []
            with concurrent.futures.ThreadPoolExecutor(WORKERS) as pool:
                for done, r in enumerate(pool.map(one, enumerate(jobs)), 1):
                    results.append(r)
                    if done % 10 == 0 or done == len(jobs):
                        print(f"  {repo}: {done}/{len(jobs)} graphs", flush=True)
            triples, raw = sum(r[0] for r in results), sum(r[1] for r in results)
            with open(part, "wb") as out:
                for r in results:
                    with open(r[2], "rb") as f:
                        shutil.copyfileobj(f, out)
            shutil.rmtree(tmp, ignore_errors=True)
        else:
            triples, raw = _retry(lambda: _stream(f"{base}?infer=false", part, timeout=timeout), repo, retries)
        if triples == 0:
            raise RuntimeError("empty export")
        on_disk = verify_gzip(part)
        if on_disk < triples:
            raise RuntimeError(f"{repo}: file holds {on_disk} lines, expected {triples}")
        os.replace(part, path)
    finally:
        if os.path.exists(part):
            os.unlink(part)
    sha = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            sha.update(block)
    return {"repo": repo, "path": path, "triples": triples, "rawBytes": raw, "bytes": os.path.getsize(path),
            "sha256": sha.hexdigest(), "seconds": round(time.time() - started, 1)}
