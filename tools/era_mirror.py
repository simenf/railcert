#!/usr/bin/env python3
"""Mirror ERA's public knowledge graphs onto our own infrastructure.

    python tools/era_mirror.py dump    [--repos ERATV-KG,ERA-Onto] [--work build/era]
    python tools/era_mirror.py build   [--work build/era]
    python tools/era_mirror.py publish [--work build/era]   # needs Cloudflare credentials
    python tools/era_mirror.py all     [--weekly auto|yes|no]

dump     downloads each repository as gzip'd N-Triples (explicit statements) into <work>/dumps/.
build    projects the dumps: tools/data/eratv.json.gz (the map snapshot) and <work>/sql/<dataset>.sql (D1).
publish  uploads the dumps to R2 (dumps/<repo>/<date>.nt.gz and latest.nt.gz), imports the SQL into D1
         and records the run in mirror_runs.

Safety: build refuses to replace the ERATV snapshot if the new register has far fewer registrations than the
previous one, and every D1 dataset is swapped in only after it has fully loaded.
"""
import argparse
import datetime as dt
import gzip
import json
import os
import shutil
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)

from era_kg import config, dump, eradis, eratv, eratv_site, rinf, snapshot, tables, vkm  # noqa: E402
from era_kg.d1 import SqlFile, lit  # noqa: E402
from era_kg.labels import Labels  # noqa: E402

SNAPSHOT = os.path.join(HERE, "data", "eratv.json.gz")
SITE = os.path.join(HERE, "data", "eratv_site.json.gz")  # live ERATV website list (names, versions not in the graph)
ONLINE_SNAPSHOT = os.path.join(ROOT, "99_Reference_Map", "online", "data", "eratv.json.gz")
D1_DATABASE = os.environ.get("ERA_D1_DATABASE", "railcert-era")
R2_BUCKET = os.environ.get("ERA_R2_BUCKET", "railcert-era-mirror")
DATA_API = os.path.join(ROOT, "data-api")
MIN_SHARE = 0.8  # a new ERATV snapshot must keep at least 80 % of the previous registrations


def manifest_path(work):
    return os.path.join(work, "manifest.json")


def load_manifest(work):
    try:
        with open(manifest_path(work), encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {"endpoint": {}, "repos": {}}


def save_manifest(work, m):
    os.makedirs(work, exist_ok=True)
    with open(manifest_path(work), "w", encoding="utf-8") as f:
        json.dump(m, f, indent=1)


def weekly_due(flag):
    if flag == "yes":
        return True
    if flag == "no":
        return False
    return dt.datetime.now(dt.timezone.utc).weekday() == 6  # Sundays


def cmd_dump(args):
    repos = args.repos.split(",") if args.repos else [
        r for r in config.REPOSITORIES if r not in config.WEEKLY or weekly_due(args.weekly)]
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
    if not args.repos or "ERATV-KG" in args.repos.split(","):
        print("Fetching the ERATV website list …", flush=True)
        try:
            site = eratv_site.fetch()
            eratv_site.save(site, SITE)
            print(f"  {len(site['records']):,} type versions", flush=True)
        except Exception as exc:  # the website is a supplement; keep the previous copy
            print(f"  Warning: ERATV website list not refreshed ({exc}); keeping {os.path.relpath(SITE, ROOT)}", flush=True)
    m["endpoint"] = {r: config.endpoint(r) for r in config.REPOSITORIES}
    save_manifest(args.work, m)
    if "ERATV-KG" in failed or "ERA-Onto" in failed:
        raise SystemExit("ERATV or the ontology could not be downloaded; nothing will be rebuilt.")
    if failed:
        print("Warning: not refreshed this run: " + ", ".join(failed), flush=True)


def _previous_count():
    try:
        with gzip.open(SNAPSHOT, "rt", encoding="utf-8") as f:
            return sum(1 for r in json.load(f).get("regs", []) if r.get("src") != "site")
    except (OSError, ValueError):
        return 0


def cmd_build(args):
    m = load_manifest(args.work)
    dumps = lambda r: os.path.join(args.work, "dumps", f"{r}.nt.gz")
    have = lambda r: r in m["repos"] and os.path.exists(dumps(r))
    sql_dir = os.path.join(args.work, "sql")
    shutil.rmtree(sql_dir, ignore_errors=True)
    os.makedirs(sql_dir)
    labels = Labels()
    for r in ("ERA-Onto", "ERATV-KG"):
        if have(r):
            labels.ingest(dumps(r))
    built = []
    if have("ERATV-KG"):
        proj = eratv.build(dumps("ERATV-KG"), labels)
        n, prev = len(proj["regs"]), _previous_count()
        if n == 0 or (prev and n < prev * MIN_SHARE):
            raise SystemExit(f"ERATV projection has {n} registrations (previous {prev}); keeping the previous snapshot.")
        st = m["repos"]["ERATV-KG"]
        site = eratv_site.load(SITE)
        codes = {**{v: k for k, v in eratv.COUNTRIES.items()}, "European Union": "EU"}
        codes.update({r["msName"]: r["ms"] for r in proj["regs"] if r["msName"] and r["ms"]})
        merged = eratv_site.merge(proj, site, codes)
        print(f"  ERATV website: {merged['named']:,} names taken from the website, {merged['added']:,} versions only on the website")
        meta = {"updatedAt": st["fetchedAt"], "source": f"{config.endpoint('ERATV-KG')}/repositories/ERATV-KG",
                "triples": st["triples"], "guide": "https://rinf.data.era.europa.eu/era-vocabulary/eratv-appGuide/",
                "site": {"fetchedAt": site["fetchedAt"], "source": site["source"], "records": len(site["records"])} if site else None}
        size = snapshot.write_gz(snapshot.compact(proj, meta), SNAPSHOT)
        os.makedirs(os.path.dirname(ONLINE_SNAPSHOT), exist_ok=True)
        shutil.copyfile(SNAPSHOT, ONLINE_SNAPSHOT)
        print(f"ERATV: {n:,} graph registrations + {merged['added']:,} website-only, {len(proj['params'])} parameters → {os.path.relpath(SNAPSHOT, ROOT)} ({size / 1e6:.2f} MB)")
        sql = SqlFile(os.path.join(sql_dir, "eratv.sql"))
        tables.eratv_rows(proj, sql)
        print(f"  D1 eratv: {sql.rows:,} rows, {sql.close() / 1e6:.1f} MB SQL")
        built.append("eratv")
    if have("ERADIS-KG"):
        rows = eradis.build(dumps("ERADIS-KG"))
        sql = SqlFile(os.path.join(sql_dir, "eradis.sql"))
        eradis.rows_to_sql(rows, sql)
        print(f"ERADIS: {sql.rows:,} documents, {sql.close() / 1e6:.1f} MB SQL")
        built.append("eradis")
    if have("rinf-plus"):
        rows = rinf.build(dumps("rinf-plus"), labels)
        sql = SqlFile(os.path.join(sql_dir, "rinf.sql"))
        rinf.rows_to_sql(rows, sql)
        print(f"RINF: {sql.rows:,} sections of line, {sql.close() / 1e6:.1f} MB SQL")
        built.append("rinf")
    if have("VKM-KG"):
        rows = vkm.build(dumps("VKM-KG"))
        sql = SqlFile(os.path.join(sql_dir, "vkm.sql"))
        vkm.rows_to_sql(rows, sql)
        print(f"VKM: {sql.rows:,} keeper markings, {sql.close() / 1e6:.1f} MB SQL")
        built.append("vkm")
    m["built"] = built
    save_manifest(args.work, m)
    with open(os.path.join(DATA_API, "schema.sql"), "w", encoding="utf-8") as f:
        f.write("-- Generated by tools/era_mirror.py from tools/era_kg/tables.py. Do not edit by hand.\n")
        f.write(tables.schema_sql())


def run(cmd, **kw):
    print("$ " + " ".join(cmd), flush=True)
    subprocess.run(cmd, check=True, **kw)


def wrangler(*args):
    run(["npx", "--yes", "wrangler@4", *args], cwd=DATA_API)


def r2_put(local, key, content_type="application/gzip"):
    """Upload to R2. Uses the S3 API (multipart, any size) when R2 keys are set, else wrangler (< 300 MB)."""
    account = os.environ.get("CLOUDFLARE_ACCOUNT_ID")
    if os.environ.get("R2_ACCESS_KEY_ID") and account and shutil.which("aws"):
        env = {**os.environ, "AWS_ACCESS_KEY_ID": os.environ["R2_ACCESS_KEY_ID"],
               "AWS_SECRET_ACCESS_KEY": os.environ["R2_SECRET_ACCESS_KEY"], "AWS_DEFAULT_REGION": "auto"}
        run(["aws", "s3", "cp", local, f"s3://{R2_BUCKET}/{key}", "--endpoint-url",
             f"https://{account}.r2.cloudflarestorage.com", "--only-show-errors", "--content-type", content_type], env=env)
    elif os.path.getsize(local) < 300 * 1024 * 1024:
        wrangler("r2", "object", "put", f"{R2_BUCKET}/{key}", "--file", os.path.abspath(local), "--remote",
                 "--content-type", content_type)
    else:
        raise RuntimeError(f"{local} is over 300 MB; set R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY to upload it")


def cmd_publish(args):
    m = load_manifest(args.work)
    day = dt.datetime.now(dt.timezone.utc).date().isoformat()
    runs = []
    for repo, st in m["repos"].items():
        local = os.path.join(args.work, st["path"])
        if not os.path.exists(local) or st.get("publishedSha") == st["sha256"]:
            continue
        key = f"dumps/{repo}/{day}.nt.gz"
        r2_put(local, key)
        r2_put(local, f"dumps/{repo}/latest.nt.gz")
        st["publishedSha"], st["r2Key"] = st["sha256"], key
        runs.append([repo, st["fetchedAt"], st["triples"], st["bytes"], st["sha256"], key])
    manifest = {"endpoint": m["endpoint"], "updatedAt": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
                "repos": {r: {k: v for k, v in st.items() if k not in ("path",)} for r, st in m["repos"].items()}}
    tmp = os.path.join(args.work, "r2-manifest.json")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=1)
    r2_put(tmp, "manifest.json", "application/json")
    if os.path.exists(SNAPSHOT):
        r2_put(SNAPSHOT, "snapshots/eratv.json.gz")
    sql_dir = os.path.join(args.work, "sql")
    # schema first (idempotent), then each dataset, then the run log
    wrangler("d1", "execute", D1_DATABASE, "--env", "production", "--remote", "--yes", "--file", os.path.join(DATA_API, "schema.sql"))
    for ds in m.get("built", []):
        wrangler("d1", "execute", D1_DATABASE, "--env", "production", "--remote", "--yes", "--file", os.path.abspath(os.path.join(sql_dir, f"{ds}.sql")))
    log = SqlFile(os.path.join(sql_dir, "runs.sql"))
    if runs:
        log.insert("mirror_runs", ["repo", "fetched_at", "triples", "bytes", "sha256", "r2_key"], runs)
    log.raw("INSERT OR REPLACE INTO meta (key, value) VALUES ('manifest', " + lit(manifest) + ");")
    log.close()
    wrangler("d1", "execute", D1_DATABASE, "--env", "production", "--remote", "--yes", "--file", os.path.abspath(log.path))
    save_manifest(args.work, m)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("command", choices=["dump", "build", "publish", "all"])
    ap.add_argument("--work", default=os.path.join(ROOT, "build", "era"))
    ap.add_argument("--repos", help="comma-separated repository ids (default: all due today)")
    ap.add_argument("--weekly", choices=["auto", "yes", "no"], default="auto",
                    help="include the large weekly repositories (default: Sundays)")
    args = ap.parse_args()
    if args.command in ("dump", "all"):
        cmd_dump(args)
    if args.command in ("build", "all"):
        cmd_build(args)
    if args.command in ("publish", "all"):
        cmd_publish(args)


if __name__ == "__main__":
    main()
