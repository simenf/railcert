#!/usr/bin/env python3
"""Mirror ERA's public knowledge graphs into static files for the map and tables for the ask app.

    python tools/era_mirror.py pull    # previous state from R2 (ERADIS/RINF projections, ERATV website list)
    python tools/era_mirror.py dump    [--repos ERATV-KG,ERA-Onto] [--weekly auto|yes|no]
    python tools/era_mirror.py build
    python tools/era_mirror.py publish # needs Cloudflare credentials
    python tools/era_mirror.py all     # pull, dump, build, publish

pull     downloads <work>/state/ from the private bucket (skipped without credentials).
dump     downloads ERATV and the ERA ontology (nightly) and ERADIS and RINF (weekly) as gzip'd N-Triples into
         <work>/dumps/, and the ERATV website's public list into <work>/state/.
build    projects the dumps into
           <work>/public/      the public bucket's layout: v/<version>/eratv.json.gz, v/<version>/rinf/<C>.json.gz,
                               latest.json (see era_kg/publicdata.py)
           <work>/sql/         eratv.sql, rinf.sql for the ask database (tables in era_kg/tables.py)
           <work>/state/       ERADIS and RINF projections, so nights without those downloads can reuse them
           worker/era_schema.sql and 99_Reference_Map/era-data/ (the local map edition's offline copy)
publish  uploads the new version folder, loads changed tables into D1 railcert-ask, then switches latest.json,
         saves <work>/state/ and the latest raw dumps to the private bucket and deletes old version folders.

Safety: build refuses to publish an ERATV register with far fewer registrations than the current one; a failed
run never touches latest.json, so the map keeps the previous complete version; every D1 table is loaded as
<table>_new and swapped in only at the end of its file.
"""
import argparse
import datetime as dt
import gzip
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)

from era_kg import config, dump, eradis, eratv, eratv_site, publicdata, rinf, snapshot, tables  # noqa: E402
from era_kg.d1 import SqlFile  # noqa: E402
from era_kg.labels import Labels  # noqa: E402

WORKER = os.path.join(ROOT, "worker")
MAP_DIR = os.path.join(ROOT, "99_Reference_Map")
PUBLIC_URL = os.environ.get("ERA_PUBLIC_URL", "https://data.rail.simenf.com").rstrip("/")
PUBLIC_BUCKET = os.environ.get("ERA_PUBLIC_BUCKET", "railcert-era-public")
PRIVATE_BUCKET = os.environ.get("ERA_PRIVATE_BUCKET", "railcert-library")
PRIVATE_PREFIX = "era-mirror/"
D1_DATABASE = os.environ.get("ERA_D1_DATABASE", "railcert-ask")
MIN_SHARE = 0.8  # a new ERATV register must keep at least 80 % of the current graph registrations
STATE_FILES = ("eratv_site.json.gz", "eradis.json.gz", "rinf.json.gz")
IMMUTABLE = "public, max-age=31536000, immutable"


def p_state(work, name):
    return os.path.join(work, "state", name)


def manifest_path(work):
    return os.path.join(work, "manifest.json")


def load_manifest(work):
    return publicdata.read_json(manifest_path(work)) or {"endpoint": {}, "repos": {}}


def save_manifest(work, m):
    publicdata.write_json(manifest_path(work), m)


def weekly_due(flag):
    if flag == "yes":
        return True
    if flag == "no":
        return False
    return dt.datetime.now(dt.timezone.utc).weekday() == 6  # Sundays


def have_credentials():
    """CI sets CLOUDFLARE_API_TOKEN; on your own machine `wrangler login` is enough (plus the account id)."""
    return bool(os.environ.get("CLOUDFLARE_ACCOUNT_ID"))


# ------------------------------------------------------------------------------------------------ R2 / D1

def run(cmd, **kw):
    print("$ " + " ".join(cmd), flush=True)
    return subprocess.run(cmd, check=True, **kw)


def wrangler(*args, check=True):
    print("$ wrangler " + " ".join(args), flush=True)
    local = os.path.join(WORKER, "node_modules", ".bin", "wrangler")
    cmd = [local] if os.path.exists(local) else ["npx", "--yes", "wrangler@4"]
    return subprocess.run([*cmd, *args], cwd=WORKER, check=check)


def _s3():
    """aws CLI against R2's S3 API when R2 keys are set (multipart, any size); else None → wrangler."""
    account = os.environ.get("CLOUDFLARE_ACCOUNT_ID")
    if not (os.environ.get("R2_ACCESS_KEY_ID") and account and shutil.which("aws")):
        return None
    env = {**os.environ, "AWS_ACCESS_KEY_ID": os.environ["R2_ACCESS_KEY_ID"],
           "AWS_SECRET_ACCESS_KEY": os.environ["R2_SECRET_ACCESS_KEY"], "AWS_DEFAULT_REGION": "auto"}
    return env, ["--endpoint-url", f"https://{account}.r2.cloudflarestorage.com", "--only-show-errors"]


def r2_put(bucket, local, key, content_type="application/gzip", cache=None):
    s3 = _s3()
    if s3:
        env, extra = s3
        cmd = ["aws", "s3", "cp", local, f"s3://{bucket}/{key}", *extra, "--content-type", content_type]
        run(cmd + (["--cache-control", cache] if cache else []), env=env)
    elif os.path.getsize(local) < 300 * 1024 * 1024:
        wrangler("r2", "object", "put", f"{bucket}/{key}", "--file", os.path.abspath(local), "--remote",
                 "--content-type", content_type, *(["--cache-control", cache] if cache else []))
    else:
        raise RuntimeError(f"{local} is over 300 MB; set R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY to upload it")


def r2_get(bucket, key, local):
    """True if downloaded; False if the object does not exist. Any other failure (bad keys, no access,
    network) raises, so a run never mistakes "could not read the saved state" for "there is none"."""
    os.makedirs(os.path.dirname(local), exist_ok=True)
    s3 = _s3()
    if s3:
        env, extra = s3
        r = subprocess.run(["aws", "s3", "cp", f"s3://{bucket}/{key}", local, *extra], env=env,
                           capture_output=True, text=True)
    else:
        cmd = [os.path.join(WORKER, "node_modules", ".bin", "wrangler")]
        if not os.path.exists(cmd[0]):
            cmd = ["npx", "--yes", "wrangler@4"]
        r = subprocess.run([*cmd, "r2", "object", "get", f"{bucket}/{key}", "--file", os.path.abspath(local), "--remote"],
                           cwd=WORKER, capture_output=True, text=True)
    if r.returncode == 0 and os.path.exists(local):
        return True
    err = (r.stderr or "") + (r.stdout or "")
    if re.search(r"\(404\)|NoSuchKey|does not exist|not found", err, re.I):
        return False
    raise RuntimeError(f"could not read {bucket}/{key}: {err.strip()[-400:]}")


def r2_delete(bucket, key):
    s3 = _s3()
    if s3:
        env, extra = s3
        subprocess.run(["aws", "s3", "rm", f"s3://{bucket}/{key}", *extra], env=env)
    else:
        wrangler("r2", "object", "delete", f"{bucket}/{key}", "--remote", check=False)


def d1_execute(path):
    wrangler("d1", "execute", D1_DATABASE, "--env", "production", "--remote", "--yes", "--file", os.path.abspath(path))


def fetch_public(path, local=None):
    """GET <PUBLIC_URL>/<path>; returns bytes (or writes local). None if unavailable."""
    try:
        req = urllib.request.Request(f"{PUBLIC_URL}/{path}", headers={"User-Agent": dump.USER_AGENT})
        with urllib.request.urlopen(req, timeout=60) as r:
            data = r.read()
    except Exception as exc:  # first run, offline, or the bucket is not set up yet
        print(f"  ({PUBLIC_URL}/{path}: {exc})", flush=True)
        return None
    if local:
        os.makedirs(os.path.dirname(local), exist_ok=True)
        with open(local, "wb") as f:
            f.write(data)
    return data


# ------------------------------------------------------------------------------------------------ commands

def cmd_pull(args):
    if not have_credentials():
        print("pull: no Cloudflare credentials; using whatever is in " + os.path.join(args.work, "state"), flush=True)
        return
    for name in STATE_FILES:
        ok = r2_get(PRIVATE_BUCKET, PRIVATE_PREFIX + "state/" + name, p_state(args.work, name))
        print(f"  state/{name}: {'downloaded' if ok else 'not in R2 yet'}", flush=True)


def default_repos(weekly):
    return [r for r in config.MIRRORED if r not in config.WEEKLY or weekly_due(weekly)]


def cmd_dump(args):
    repos = args.repos.split(",") if args.repos else default_repos(args.weekly)
    m = load_manifest(args.work)
    failed = []
    for repo in repos:
        print(f"Downloading {repo} …", flush=True)
        try:
            st = dump.download(repo, os.path.join(args.work, "dumps"))
        except RuntimeError as exc:
            print(f"  {exc}", flush=True)
            failed.append(repo)
            continue
        st["fetchedAt"] = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
        st["path"] = os.path.relpath(st["path"], args.work)
        m["repos"][repo] = st
        print(f"  {st['triples']:,} triples · {st['bytes'] / 1e6:.1f} MB gz · {st['seconds']} s", flush=True)
    if "ERATV-KG" in repos:
        print("Fetching the ERATV website list …", flush=True)
        try:
            site = eratv_site.fetch()
            os.makedirs(os.path.join(args.work, "state"), exist_ok=True)
            eratv_site.save(site, p_state(args.work, "eratv_site.json.gz"))
            print(f"  {len(site['records']):,} type versions", flush=True)
        except Exception as exc:  # the website is a supplement; keep the previous copy
            print(f"  Warning: ERATV website list not refreshed ({exc}); keeping the previous copy", flush=True)
    m["endpoint"] = {r: config.endpoint(r) for r in config.REPOSITORIES}
    save_manifest(args.work, m)
    if "ERATV-KG" in failed or "ERA-Onto" in failed:
        raise SystemExit("ERATV or the ontology could not be downloaded; nothing will be rebuilt.")
    if failed:
        print("Warning: not refreshed this run: " + ", ".join(failed), flush=True)


def _read_gz_json(path):
    try:
        with gzip.open(path, "rt", encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def _previous(work):
    """The currently published latest.json and its ERATV registration count (the public bucket, else local)."""
    data = fetch_public("latest.json")
    if data:
        latest = json.loads(data)
        tmp = os.path.join(work, "previous", "eratv.json.gz")
        if fetch_public(latest["base"] + "eratv.json.gz", tmp):
            return latest, publicdata.eratv_count(tmp)
        return latest, 0
    latest = publicdata.read_json(os.path.join(work, "public", "latest.json"))
    if latest:
        return latest, publicdata.eratv_count(os.path.join(work, "public", latest["base"], "eratv.json.gz"))
    return None, 0


def _projection(args, m, repo, name, project):
    """Project a fresh dump (and save it to state/), or reuse the saved projection. Returns (rows, meta, fresh)."""
    path = os.path.join(args.work, "dumps", f"{repo}.nt.gz")
    saved = p_state(args.work, name)
    if repo in m["repos"] and os.path.exists(path):
        rows = project(path)
        meta = {"updatedAt": m["repos"][repo]["fetchedAt"], "source": f"{config.endpoint(repo)}/repositories/{repo}"}
        snapshot.write_gz({"meta": meta, "rows": rows}, saved)
        return rows, meta, True
    old = _read_gz_json(saved)
    if old:
        return old["rows"], old["meta"], False
    print(f"  Warning: no {repo} data (no dump this run and no saved projection)", flush=True)
    return [], None, False


def cmd_build(args):
    m = load_manifest(args.work)
    dumps = lambda r: os.path.join(args.work, "dumps", f"{r}.nt.gz")
    for r in ("ERATV-KG", "ERA-Onto"):
        if r not in m["repos"] or not os.path.exists(dumps(r)):
            raise SystemExit(f"{r} has not been downloaded; run: python tools/era_mirror.py dump")
    labels = Labels()
    for r in ("ERA-Onto", "ERATV-KG"):
        labels.ingest(dumps(r))

    eradis_rows, eradis_meta, eradis_fresh = _projection(args, m, "ERADIS-KG", "eradis.json.gz",
                                                         lambda p: eradis.project(eradis.build(p)))
    rinf_rows, rinf_meta, rinf_fresh = _projection(args, m, "rinf-plus", "rinf.json.gz", lambda p: rinf.build(p, labels))
    print(f"ERADIS: {len(eradis_rows):,} documents ({'new download' if eradis_fresh else 'saved projection' if eradis_rows else 'none'})")
    print(f"RINF: {len(rinf_rows):,} sections of line ({'new download' if rinf_fresh else 'saved projection' if rinf_rows else 'none'})")

    proj = eratv.build(dumps("ERATV-KG"), labels)
    previous, prev_n = _previous(args.work)
    n = len(proj["regs"])
    if n == 0 or (prev_n and n < prev_n * MIN_SHARE):
        raise SystemExit(f"ERATV projection has {n} registrations (published: {prev_n}); not publishing it.")
    # ERADIS and RINF come from saved projections on most nights; never publish a version that lost them
    if previous and previous.get("rinf") and not rinf_rows:
        raise SystemExit("No RINF data this run, but the published version has it; not publishing (check the state in R2).")
    if previous and previous.get("eradisUpdatedAt") and not eradis_rows:
        raise SystemExit("No ERADIS data this run, but the published version has it; not publishing (check the state in R2).")
    st = m["repos"]["ERATV-KG"]
    site = eratv_site.load(p_state(args.work, "eratv_site.json.gz"))
    codes = {**{v: k for k, v in eratv.COUNTRIES.items()}, "European Union": "EU"}
    codes.update({r["msName"]: r["ms"] for r in proj["regs"] if r["msName"] and r["ms"]})
    merged = eratv_site.merge(proj, site, codes)
    print(f"  ERATV website: {merged['named']:,} names taken from the website, {merged['added']:,} versions only on the website")
    matched = publicdata.match_certs(proj, eradis_rows)
    n_cm = sum(1 for r in proj["regs"] if r.get("cm"))
    print(f"  ERADIS: {len(matched):,} documents matched to certificate references of {n_cm:,} registrations")
    meta = {"updatedAt": st["fetchedAt"], "source": f"{config.endpoint('ERATV-KG')}/repositories/ERATV-KG",
            "triples": st["triples"], "guide": "https://rinf.data.era.europa.eu/era-vocabulary/eratv-appGuide/",
            "site": {"fetchedAt": site["fetchedAt"], "source": site["source"], "records": len(site["records"])} if site else None,
            "eradisMeta": eradis_meta}
    eratv_obj = snapshot.compact(proj, meta, matched)

    files, countries = publicdata.build_files(eratv_obj, rinf_rows, rinf_meta)
    pub = os.path.join(args.work, "public")
    shutil.rmtree(os.path.join(pub, "v"), ignore_errors=True)
    d1 = {"eratv": publicdata.sha(files["eratv"]),
          "rinf": publicdata.sha(publicdata.gz_bytes(rinf_rows)) if rinf_rows else None}
    latest = publicdata.write_version(pub, files, {
        "eratvUpdatedAt": st["fetchedAt"], "eradisUpdatedAt": (eradis_meta or {}).get("updatedAt"),
        "rinfUpdatedAt": (rinf_meta or {}).get("updatedAt"), "rinf": countries, "d1": d1}, previous)
    size = sum(len(b) for b in files.values())
    print(f"ERATV: {n:,} graph registrations + {merged['added']:,} website-only, {len(proj['params'])} parameters; "
          f"{len(countries)} RINF countries; version {latest['version']} ({size / 1e6:.1f} MB)")

    sql_dir = os.path.join(args.work, "sql")
    shutil.rmtree(sql_dir, ignore_errors=True)
    sql = SqlFile(os.path.join(sql_dir, "eratv.sql"))
    tables.eratv_rows(proj, matched, {"updatedAt": st["fetchedAt"], "version": latest["version"],
                                      "eradisUpdatedAt": (eradis_meta or {}).get("updatedAt") or ""}, sql)
    print(f"  D1 eratv: {sql.rows:,} rows, {sql.close() / 1e6:.1f} MB SQL")
    if rinf_rows:
        sql = SqlFile(os.path.join(sql_dir, "rinf.sql"))
        tables.rinf_rows(rinf_rows, {"updatedAt": rinf_meta["updatedAt"]}, sql)
        print(f"  D1 rinf: {sql.rows:,} rows, {sql.close() / 1e6:.1f} MB SQL")
    with open(os.path.join(WORKER, "era_schema.sql"), "w", encoding="utf-8") as f:
        f.write(tables.schema_sql())
    out, _ = publicdata.write_local(pub, MAP_DIR)
    print(f"  local map edition: {os.path.relpath(out, ROOT)}/")
    m["previous"] = previous
    save_manifest(args.work, m)


def cmd_publish(args):
    if not have_credentials():
        raise SystemExit("publish needs CLOUDFLARE_ACCOUNT_ID, and CLOUDFLARE_API_TOKEN or `wrangler login` (and "
                         "R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY for uploads over 300 MB).")
    m = load_manifest(args.work)
    pub = os.path.join(args.work, "public")
    latest = publicdata.read_json(os.path.join(pub, "latest.json"))
    if not latest:
        raise SystemExit("Nothing built; run: python tools/era_mirror.py build")
    previous = m.get("previous") or {}

    # 1. the new version folder (never overwritten once published)
    if latest["version"] != previous.get("version"):
        for name in latest["files"]:
            r2_put(PUBLIC_BUCKET, os.path.join(pub, latest["base"], name + ".json.gz"),
                   latest["base"] + name + ".json.gz", "application/gzip", IMMUTABLE)
    else:
        print(f"Public files unchanged (version {latest['version']}).", flush=True)

    # 2. ask database: schema (idempotent), then each dataset whose content changed
    sql_dir = os.path.join(args.work, "sql")
    d1_execute(os.path.join(WORKER, "era_schema.sql"))
    prev_d1 = previous.get("d1") or {}
    for ds in ("eratv", "rinf"):
        path = os.path.join(sql_dir, f"{ds}.sql")
        if os.path.exists(path) and (args.force_d1 or latest["d1"].get(ds) != prev_d1.get(ds)):
            d1_execute(path)
        else:
            print(f"D1 {ds}: unchanged", flush=True)

    # 3. switch the map to the new version
    r2_put(PUBLIC_BUCKET, os.path.join(pub, "latest.json"), "latest.json", "application/json",
           "public, max-age=300")

    # 4. private: state for the next run, and the latest raw dump of each repository downloaded this run
    for name in STATE_FILES:
        if os.path.exists(p_state(args.work, name)):
            r2_put(PRIVATE_BUCKET, p_state(args.work, name), PRIVATE_PREFIX + "state/" + name)
    for repo, st in m["repos"].items():
        local = os.path.join(args.work, st["path"])
        if os.path.exists(local) and st.get("publishedSha") != st["sha256"]:
            r2_put(PRIVATE_BUCKET, local, f"{PRIVATE_PREFIX}dumps/{repo}.nt.gz")
            st["publishedSha"] = st["sha256"]

    # 5. delete version folders that dropped out of the history
    keep = {h["version"] for h in latest["history"]}
    for h in previous.get("history", []):
        if h["version"] not in keep:
            for name in h["files"]:
                r2_delete(PUBLIC_BUCKET, f"v/{h['version']}/{name}.json.gz")
    # ...and folders that were uploaded by a run that failed before switching latest.json (needs the S3 API to list)
    s3 = _s3()
    if s3:
        env, extra = s3
        r = subprocess.run(["aws", "s3", "ls", f"s3://{PUBLIC_BUCKET}/v/", *extra], env=env, capture_output=True, text=True)
        for v in re.findall(r"PRE (\S+)/", r.stdout if r.returncode == 0 else ""):
            if v not in keep:
                print(f"  removing unpublished version folder v/{v}/", flush=True)
                subprocess.run(["aws", "s3", "rm", f"s3://{PUBLIC_BUCKET}/v/{v}/", "--recursive", *extra], env=env)
    m["previous"] = latest
    save_manifest(args.work, m)
    print(f"Published {PUBLIC_URL}/latest.json → {latest['version']}", flush=True)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("command", choices=["pull", "dump", "build", "publish", "all"])
    ap.add_argument("--work", default=os.path.join(ROOT, "build", "era"))
    ap.add_argument("--repos", help="comma-separated repository ids (default: all due today)")
    ap.add_argument("--weekly", choices=["auto", "yes", "no"], default="auto",
                    help="include ERADIS and RINF (default: Sundays)")
    ap.add_argument("--force-d1", action="store_true", help="reload the D1 tables even if their data is unchanged")
    args = ap.parse_args()
    if args.command in ("pull", "all"):
        cmd_pull(args)
    if args.command in ("dump", "all"):
        cmd_dump(args)
    if args.command in ("build", "all"):
        cmd_build(args)
    if args.command in ("publish", "all"):
        cmd_publish(args)


if __name__ == "__main__":
    main()
