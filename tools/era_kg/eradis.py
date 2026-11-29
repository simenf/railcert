"""Project ERADIS documents (EC declarations, NoBo/DeBo certificates, ...) for linking from ERATV."""
import re

from . import ntriples as nt
from .config import DCT, ERA, FOAF_NAME, RDF_TYPE, RDFS_COMMENT, RDFS_LABEL
from .d1 import SqlFile
from .tables import begin, finish, norm_ident

KINDS = {
    ERA + "ECDeclaration": "EC declaration",
    ERA + "CertificationLevelDocument": "Certificate (NoBo/DeBo)",
    ERA + "Certificate": "Certificate",
    ERA + "Document": "Document",
}
ELI_TITLE = "http://data.europa.eu/eli/ontology#title_short"
FIELDS = {DCT + "identifier", DCT + "description", RDFS_COMMENT, ELI_TITLE, DCT + "issued", DCT + "valid",
          ERA + "state", "http://xmlns.com/foaf/0.1/homepage", "http://www.w3.org/2000/01/rdf-schema#seeAlso",
          DCT + "creator"}


def _valid(iri):
    m = re.search(r"from-(\d{8})(?:-until-(\d{8}))?", iri or "")
    if not m:
        return ""
    f = lambda d: f"{d[:4]}-{d[4:6]}-{d[6:]}"
    return f(m.group(1)) + (" – " + f(m.group(2)) if m.group(2) else "")


def build(path):
    docs, role_body, body_name = {}, {}, {}
    for s, p, o in nt.read(path):
        if p == RDF_TYPE and o in KINDS:
            # prefer the most specific kind
            if s not in docs or list(KINDS).index(o) < list(KINDS).index(docs[s]):
                docs[s] = o
        elif p == ERA + "roleOf":
            role_body[s] = o
        elif p in (FOAF_NAME, RDFS_LABEL) and "/organisation" in s and s not in body_name:
            body_name[s] = str(o)
    rows = {s: {"kind": KINDS[k]} for s, k in docs.items()}
    for s, p, o in nt.read(path):
        if p not in FIELDS or s not in rows:
            continue
        r = rows[s]
        if p == DCT + "identifier":
            r.setdefault("ident", str(o))
        elif p in (ELI_TITLE, DCT + "description", RDFS_COMMENT):
            r.setdefault("titles", []).append(str(o))
        elif p == DCT + "issued":
            r.setdefault("issued", str(o)[:10])
        elif p == DCT + "valid":
            r.setdefault("valid", _valid(o))
        elif p == ERA + "state":
            r.setdefault("state", o.rsplit("/", 1)[-1])
        elif p in ("http://xmlns.com/foaf/0.1/homepage", "http://www.w3.org/2000/01/rdf-schema#seeAlso"):
            if str(o).startswith("http"):
                r.setdefault("url", str(o))
        elif p == DCT + "creator":
            name = body_name.get(role_body.get(o, ""), "")
            role = o.rsplit("/", 1)[-1]
            if name:
                r.setdefault("bodies", [])
                label = f"{name} ({role})"
                if label not in r["bodies"]:
                    r["bodies"].append(label)
    return rows


def rows_to_sql(rows, sql: SqlFile):
    begin(sql, ["eradis_docs"])

    def gen():
        for iri, r in rows.items():
            ident = r.get("ident", "")
            if not ident:
                continue
            titles = list(dict.fromkeys(t.strip() for t in r.get("titles", []) if t.strip()))
            yield [iri, r["kind"], ident, norm_ident(ident), " · ".join(titles)[:600], r.get("issued", ""),
                   r.get("valid", ""), r.get("state", ""), r.get("url", ""), "; ".join(r.get("bodies", []))]
    sql.insert("eradis_docs_new", ["iri", "kind", "ident", "norm", "title", "issued", "valid", "state", "url", "bodies"], gen())
    finish(sql, ["eradis_docs"])
