"""D1 tables served by the data Worker (data-api/). Single source of truth for the schema.

Each dataset is loaded into <table>_new and swapped in at the end of its file, so the API never sees a
half-loaded table. Keep data-api/src/*.ts in sync with the column names here (tests check schema.sql).
"""
import re

from .d1 import SqlFile

SCHEMA = {
    "meta": ("key TEXT PRIMARY KEY, value TEXT", []),
    "mirror_runs": (
        "repo TEXT NOT NULL, fetched_at TEXT NOT NULL, triples INTEGER, bytes INTEGER, sha256 TEXT, r2_key TEXT, "
        "PRIMARY KEY (repo, fetched_at)", []),
    "eratv_params": ("k TEXT PRIMARY KEY, label TEXT, idx TEXT, section TEXT, unit TEXT, comment TEXT, ord INTEGER", []),
    "eratv_regs": (
        "id TEXT PRIMARY KEY, ver TEXT NOT NULL, type TEXT NOT NULL, ms TEXT, ms_name TEXT, name TEXT, platform TEXT, "
        "cat TEXT, sub TEXT, mfr TEXT, status TEXT, ein TEXT, issued TEXT, modified TEXT, json TEXT NOT NULL",
        ["ver", "type", "ms", "status"]),
    # one row per value; cfg is '' for type-level values, else the configuration label
    # long texts (restrictions, notes), referenced by id from eratv_regs.json, split into parts under D1's limit
    "eratv_texts": ("id INTEGER NOT NULL, part INTEGER NOT NULL, text TEXT NOT NULL, PRIMARY KEY (id, part)", []),
    "eratv_values": ("reg TEXT NOT NULL, k TEXT NOT NULL, cfg TEXT NOT NULL, v TEXT", ["reg", "k, v"]),
    # labels of the compatibility-relevant parameters, used for RINF matching
    "eratv_codes": ("reg TEXT NOT NULL, k TEXT NOT NULL, v TEXT NOT NULL", ["reg"]),
    "eratv_certs": ("reg TEXT NOT NULL, raw TEXT NOT NULL, norm TEXT NOT NULL", ["reg", "norm"]),
    "eradis_docs": (
        "iri TEXT PRIMARY KEY, kind TEXT, ident TEXT, norm TEXT, title TEXT, issued TEXT, valid TEXT, state TEXT, "
        "url TEXT, bodies TEXT", ["norm"]),
    "rinf_sol": (
        "id TEXT PRIMARY KEY, label TEXT, country TEXT, im TEXT, length_km REAL, op_start TEXT, op_end TEXT, "
        "tracks INTEGER, gauges TEXT, gaugings TEXT, energy TEXT, tds TEXT, etcs TEXT, cpw TEXT, line_cats TEXT, "
        "max_speed INTEGER", ["country"]),
    "vkm": ("code TEXT NOT NULL, org TEXT, country TEXT, status TEXT, iri TEXT PRIMARY KEY", ["code"]),
}

DATASETS = {
    "eratv": ["eratv_params", "eratv_regs", "eratv_texts", "eratv_values", "eratv_codes", "eratv_certs"],
    "eradis": ["eradis_docs"],
    "rinf": ["rinf_sol"],
    "vkm": ["vkm"],
}


def schema_sql():
    """Full schema (for local dev / tests)."""
    out = []
    for name, (cols, idx) in SCHEMA.items():
        out.append(f"CREATE TABLE IF NOT EXISTS {name} ({cols});")
        for i, c in enumerate(idx):
            out.append(f"CREATE INDEX IF NOT EXISTS {name}_i{i} ON {name}({c});")
    return "\n".join(out) + "\n"


def begin(sql: SqlFile, tables):
    for t in tables:
        cols, _ = SCHEMA[t]
        sql.raw(f"DROP TABLE IF EXISTS {t}_new;")
        sql.raw(f"CREATE TABLE {t}_new ({cols});")


def finish(sql: SqlFile, tables):
    for t in tables:
        _, idx = SCHEMA[t]
        sql.raw(f"DROP TABLE IF EXISTS {t};")
        sql.raw(f"ALTER TABLE {t}_new RENAME TO {t};")
        for i, c in enumerate(idx):
            sql.raw(f"CREATE INDEX IF NOT EXISTS {t}_i{i} ON {t}({c});")


def norm_ident(s):
    return re.sub(r"[^A-Z0-9]", "", str(s).upper())


_EC_DECL = re.compile(r"\b[A-Z]{2}/[0-9A-Z]{8,16}/\d{4}/\d{3,6}\b")
_SPLIT = re.compile(r"\s*(?:[|;,\n]|\s-\s|\s(?:con fecha|del|z|vom|du|of|dated)\s)\s*", re.I)


def cert_candidates(raw):
    """Normalised identifiers a free-text ERATV certificate reference may correspond to in ERADIS."""
    out = []
    text = str(raw)
    for m in _EC_DECL.finditer(text.upper()):
        out.append(norm_ident(m.group(0)))
    for part in _SPLIT.split(text):
        part = re.sub(r"^.*?:\s*", "", part) if ":" in part and "/" in part.split(":", 1)[1] else part
        part = re.sub(r"\s+rev\.?\s*\d+.*$", "", part, flags=re.I)
        n = norm_ident(part)
        if len(n) >= 8 and sum(c.isdigit() for c in n) >= 4:
            out.append(n)
    seen, uniq = set(), []
    for n in out:
        if n not in seen:
            seen.add(n)
            uniq.append(n)
    return uniq


TEXT_PART = 40_000


def eratv_rows(proj, sql: SqlFile):
    """ERATV tables. Registrations are stored in the snapshot's compact form (texts by id) so no row nears the limit."""
    import json
    from .snapshot import compact
    tables = DATASETS["eratv"]
    begin(sql, tables)
    small = compact(proj, {})
    sql.insert("eratv_params_new", ["k", "label", "idx", "section", "unit", "comment", "ord"],
               ([p["k"], p["l"], p["i"], p["s"], p["u"], p["c"], i] for i, p in enumerate(proj["params"])))
    sql.insert("eratv_texts_new", ["id", "part", "text"],
               ([i, k, t[k * TEXT_PART:(k + 1) * TEXT_PART]] for i, t in enumerate(small["texts"])
                for k in range((len(t) + TEXT_PART - 1) // TEXT_PART or 1)))
    sql.insert("eratv_regs_new", ["id", "ver", "type", "ms", "ms_name", "name", "platform", "cat", "sub", "mfr",
                                  "status", "ein", "issued", "modified", "json"],
               ([r["id"], r["ver"], r["type"], r["ms"], r["msName"], r["name"], r["platform"], r["cat"], r["sub"],
                 "; ".join(r["mfr"]), r["status"], r["ein"], r["issued"], r["modified"],
                 json.dumps(r, ensure_ascii=False, separators=(",", ":"))]
                for r in small["regs"]))

    def values():
        for r in proj["regs"]:
            for k, vals in r["p"].items():
                for v in vals:
                    yield [r["id"], k, "", v]
            for k, entries in r["cp"].items():
                for cfg, vals in entries:
                    for v in vals:
                        yield [r["id"], k, cfg, v]
    sql.insert("eratv_values_new", ["reg", "k", "cfg", "v"], values())
    sql.insert("eratv_codes_new", ["reg", "k", "v"],
               ([r["id"], k, v] for r in proj["regs"] for k, vals in r["codes"].items() for v in vals))
    sql.insert("eratv_certs_new", ["reg", "raw", "norm"],
               ([r["id"], c, n] for r in proj["regs"] for c in r["certs"] for n in cert_candidates(c)))
    finish(sql, tables)
