"""Project RINF sections of line into one row with the track parameters that matter for a
first-cut vehicle / route compatibility check (gauge, gauging, energy, train detection, train protection).
"""
import collections

from . import ntriples as nt
from .config import ERA, RDF_TYPE, RDFS_LABEL
from .d1 import SqlFile
from .labels import Labels
from .tables import begin, finish

SOL = ERA + "SectionOfLine"
WANT = {
    RDF_TYPE, RDFS_LABEL, ERA + "hasPart", ERA + "inCountry", ERA + "infrastructureManager",
    ERA + "lengthOfSectionOfLine", ERA + "opStart", ERA + "opEnd", ERA + "opName",
    ERA + "wheelSetGauge", ERA + "gaugingProfile", ERA + "lineCategory", ERA + "maximumPermittedSpeed",
    ERA + "contactLineSystem", ERA + "energySupplySystem", ERA + "contactLineSystemType",
    ERA + "trainDetectionSystem", ERA + "trainDetectionSystemType", ERA + "etcs", ERA + "etcsLevelType",
    ERA + "protectionLegacySystem", ERA + "otherTrainProtection",
}
TYPES = {SOL, ERA + "RunningTrack", ERA + "OperationalPoint"}


# pass 1: which subjects matter (sections, their tracks, the systems and operational points they point to)
LINKS = {ERA + "hasPart", ERA + "contactLineSystem", ERA + "trainDetectionSystem", ERA + "etcs",
         ERA + "opStart", ERA + "opEnd"}


def build(path, labels: Labels):
    """Two passes over the dump so memory stays proportional to the sections of line, not the whole RINF graph."""
    sols, links = set(), collections.defaultdict(list)
    for subj, p, o in nt.read(path):
        if p == RDF_TYPE and o == SOL:
            sols.add(subj)
        elif p in LINKS:
            links[subj].append((p, o))
    keep = set(sols)
    tracks = {o for sol in sols for p, o in links.get(sol, ()) if p == ERA + "hasPart"}
    keep |= tracks
    keep |= {o for sol in sols for p, o in links.get(sol, ()) if p in (ERA + "opStart", ERA + "opEnd")}
    keep |= {o for t in tracks for p, o in links.get(t, ()) if p in (ERA + "contactLineSystem", ERA + "trainDetectionSystem", ERA + "etcs")}
    del links
    s = collections.defaultdict(lambda: collections.defaultdict(list))
    for subj, p, o in nt.read(path):
        if subj in keep and p in WANT and not (p == RDF_TYPE and o not in TYPES):
            s[subj][p].append(o)

    def one(x, p):
        v = s.get(x, {}).get(p)
        return v[0] if v else ""

    def lbl(iri):
        return labels.concept(iri) if nt.is_iri(iri) else str(iri)

    rows = []
    for sol, po in s.items():
        if SOL not in po.get(RDF_TYPE, []):
            continue
        sets = {k: set() for k in ("gauges", "gaugings", "energy", "tds", "etcs", "cpw", "line_cats")}
        speed, tracks = 0, 0
        for t in po.get(ERA + "hasPart", []):
            tp = s.get(t)
            if not tp:
                continue
            tracks += 1
            sets["gauges"].update(lbl(x) for x in tp.get(ERA + "wheelSetGauge", []))
            sets["gaugings"].update(lbl(x) for x in tp.get(ERA + "gaugingProfile", []))
            sets["line_cats"].update(lbl(x) for x in tp.get(ERA + "lineCategory", []))
            for v in tp.get(ERA + "maximumPermittedSpeed", []):
                try:
                    speed = max(speed, int(float(v)))
                except ValueError:
                    pass
            for cls in tp.get(ERA + "contactLineSystem", []):
                es = s.get(cls, {}).get(ERA + "energySupplySystem", [])
                if es:
                    sets["energy"].update(lbl(x) for x in es)
                elif "Not_Electrified" in cls or "not-electrified" in one(cls, ERA + "contactLineSystemType").lower():
                    sets["energy"].add("Not electrified")
                else:
                    typ = one(cls, ERA + "contactLineSystemType")
                    if typ and lbl(typ).lower().startswith("not"):
                        sets["energy"].add("Not electrified")
            for tds in tp.get(ERA + "trainDetectionSystem", []):
                sets["tds"].update(lbl(x) for x in s.get(tds, {}).get(ERA + "trainDetectionSystemType", []))
            for e in tp.get(ERA + "etcs", []):
                sets["etcs"].update(lbl(x) for x in s.get(e, {}).get(ERA + "etcsLevelType", []))
            sets["cpw"].update(lbl(x) for x in tp.get(ERA + "protectionLegacySystem", []) + tp.get(ERA + "otherTrainProtection", []))
        op = lambda x: str(one(x, ERA + "opName") or one(x, RDFS_LABEL) or x.rsplit("/", 1)[-1])
        try:
            length = float(one(sol, ERA + "lengthOfSectionOfLine") or 0)
        except ValueError:
            length = 0.0
        rows.append({
            "id": sol.rsplit("/", 1)[-1], "label": str(one(sol, RDFS_LABEL)),
            "country": str(one(sol, ERA + "inCountry")).rsplit("/", 1)[-1],
            "im": str(one(sol, ERA + "infrastructureManager")).rsplit("/", 1)[-1],
            "length_km": round(length, 3), "op_start": op(one(sol, ERA + "opStart")) if one(sol, ERA + "opStart") else "",
            "op_end": op(one(sol, ERA + "opEnd")) if one(sol, ERA + "opEnd") else "", "tracks": tracks,
            **{k: sorted(v - {""}) for k, v in sets.items()}, "max_speed": speed or None,
        })
    return rows


def rows_to_sql(rows, sql: SqlFile):
    cols = ["id", "label", "country", "im", "length_km", "op_start", "op_end", "tracks", "gauges", "gaugings",
            "energy", "tds", "etcs", "cpw", "line_cats", "max_speed"]
    begin(sql, ["rinf_sol"])
    sql.insert("rinf_sol_new", cols, ([r[c] for c in cols] for r in rows))
    finish(sql, ["rinf_sol"])
