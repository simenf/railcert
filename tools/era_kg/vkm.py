"""Project vehicle keeper markings (VKM): code -> keeper organisation."""
from . import ntriples as nt
from .config import ERA, FOAF_NAME, RDFS_LABEL
from .d1 import SqlFile
from .tables import begin, finish


def build(path):
    marks, names = {}, {}
    for s, p, o in nt.read(path):
        if p == ERA + "vkmCode":
            marks.setdefault(s, {})["code"] = str(o)
        elif p == ERA + "isRoleOf":
            marks.setdefault(s, {})["body"] = o
        elif p == ERA + "inCountry":
            marks.setdefault(s, {})["country"] = o.rsplit("/", 1)[-1]
        elif p == ERA + "vkmStatus":
            marks.setdefault(s, {})["status"] = o.rsplit("/", 1)[-1]
        elif p in (FOAF_NAME, RDFS_LABEL) and "/body/organisation/vkm/" in s:
            names.setdefault(s, str(o))
    return [{"iri": s, "code": m["code"], "org": names.get(m.get("body", ""), ""), "country": m.get("country", ""),
             "status": m.get("status", "")} for s, m in marks.items() if m.get("code")]


def rows_to_sql(rows, sql: SqlFile):
    begin(sql, ["vkm"])
    sql.insert("vkm_new", ["iri", "code", "org", "country", "status"],
               ([r["iri"], r["code"], r["org"], r["country"], r["status"]] for r in rows))
    finish(sql, ["vkm"])
