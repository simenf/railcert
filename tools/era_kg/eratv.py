"""Project the ERATV knowledge graph into one record per registration (type version x member state).

Input: the ERATV-KG N-Triples dump (plus labels from ERA-Onto). Output: a compact dict used both for the
map's embedded snapshot and for the D1 tables served by the data Worker.
"""
import collections
import re

from . import ntriples as nt
from .config import COUNTRY, DCT, ERA, FOAF_NAME, RDF_TYPE, RDFS_COMMENT, RDFS_LABEL, TIME, VPA
from .labels import Labels, concept_key, humanize

VT = ERA + "VehicleType"

COUNTRIES = {
    "AUT": "Austria", "BEL": "Belgium", "BGR": "Bulgaria", "HRV": "Croatia", "CYP": "Cyprus", "CZE": "Czechia",
    "DNK": "Denmark", "EST": "Estonia", "FIN": "Finland", "FRA": "France", "DEU": "Germany", "GRC": "Greece",
    "HUN": "Hungary", "IRL": "Ireland", "ITA": "Italy", "LVA": "Latvia", "LTU": "Lithuania", "LUX": "Luxembourg",
    "MLT": "Malta", "NLD": "Netherlands", "POL": "Poland", "PRT": "Portugal", "ROU": "Romania", "SVK": "Slovakia",
    "SVN": "Slovenia", "ESP": "Spain", "SWE": "Sweden", "NOR": "Norway", "CHE": "Switzerland", "GBR": "United Kingdom",
    "LIE": "Liechtenstein", "MKD": "North Macedonia", "SRB": "Serbia", "MNE": "Montenegro", "BIH": "Bosnia and Herzegovina",
    "ALB": "Albania", "TUR": "Türkiye", "EUR": "European Union",
}

# ERATV parameter groups (Implementing Decision 2011/665 Annex II), keyed by index prefix.
SECTIONS = [
    ("0", "Identification"), ("1", "Identification"), ("2", "Type holder"), ("3", "Authorisation and restrictions"),
    ("4.1", "General characteristics"), ("4.2", "Gauging"), ("4.3", "Environmental conditions"),
    ("4.4", "Fire safety"), ("4.5", "Masses and axle loads"), ("4.6", "Speed and cant deficiency"),
    ("4.7", "Braking"), ("4.8", "Geometry and running"), ("4.9", "Coupling, axle monitoring and lubrication"),
    ("4.10", "Energy supply"), ("4.11", "Noise"), ("4.12", "Passengers and PRM"),
    ("4.13.1", "Control-command: ETCS and train protection"), ("4.13.2", "Control-command: radio"),
    ("4.13.3", "Control-command: ATO"), ("4.13", "Control-command"), ("4.14", "Train detection compatibility"),
    ("4.15", "Derailment detection"),
]

# Properties the ontology defines without a label or ERATV index (deprecated "hasX" variants in the UAT data).
OVERRIDES = {
    "hasEddyCurrentBrakingFitted": ("Eddy current braking fitted", "4.7.4.1.1"),
    "hasMagneticBrakingFitted": ("Magnetic braking fitted", "4.7.4.2.1"),
    "hasFlangeLubricationFitted": ("Flange lubrication fitted", "4.9.3.1"),
    "hasParkingBrakeMandatory": ("Parking brake mandatory", "4.7.3.1"),
    "hasPreventRegenerativeBrakeUse": ("Prevent regenerative brake use", "4.7.4.3.2"),
    "hasEnergyMeterInstalled": ("Energy meter installed", "4.10.12"),
    "hasReferencePassByNoiseLevel": ("Reference pass-by noise level", "4.11.2"),
    "minimumWheelDiameter": ("Minimum wheel diameter for fixed obtuse crossings", "4.14.2.6"),
}

# Predicates that are structure, not parameters.
STRUCTURAL = {
    RDF_TYPE, DCT + "identifier", VPA + "definesCase", ERA + "configDependentParameter", ERA + "certificate",
    ERA + "vehicleTypeManufacturer", ERA + "vehicleTypeNumber", ERA + "vehicleTypePlatform",
    ERA + "alternativeTypeName", ERA + "vehicleCategory", ERA + "vehicleSubCategory", ERA + "forConfiguration",
    RDFS_LABEL,
}
NESTED = {ERA + "axleSpacingDistance", ERA + "hasBrakingPerformance", ERA + "permissiblePayloadForLineCategory"}
# Grouping / super-properties GraphDB sometimes asserts; never parameters.
SKIP_PREFIX = ("vehicleTypeTechnical", "rinfTechnical", "ccsSubsystem", "infraSubsystem", "energySubsystem")


# ERATV category codes are the first two digits of the type number; ERA's scheme groups them as 1X, 3X-4X, 5X, 7X.
CATEGORY_GROUPS = {"1": "Traction vehicles", "3": "Hauled passenger vehicles", "4": "Hauled passenger vehicles",
                   "5": "Freight wagons", "7": "Special vehicles", "9": "Special vehicles"}


def category(code):
    code = str(code).strip()
    if re.fullmatch(r"\d{2}", code):
        return f"{CATEGORY_GROUPS.get(code[0], 'Category')} ({code})"
    return code


def section_of(index):
    if not index:
        return "Other parameters"
    first = re.split(r"\s*\|\s*", index)[0]
    for prefix, name in SECTIONS:
        if first == prefix or first.startswith(prefix + "."):
            return name
    return "Other parameters"


def index_key(index):
    first = re.split(r"\s*\|\s*", index or "")[0]
    parts = re.findall(r"\d+|[a-z]+", first)
    return [int(p) if p.isdigit() else 0 for p in parts] or [99]


def fmt_literal(o):
    s = str(o).strip()
    dt = (getattr(o, "dt", None) or "").rsplit("#", 1)[-1]
    if dt == "boolean" or s in ("true", "false"):
        return {"true": "Yes", "false": "No"}.get(s, s)
    if re.fullmatch(r"-?\d+\.\d+(E-?\d+)?|-?\d+E-?\d+", s, re.I):
        try:
            v = float(s)
            out = f"{v:.3f}".rstrip("0").rstrip(".") if abs(v) < 1e7 else str(v)
            return out if out not in ("-0", "") else "0"
        except ValueError:
            return s
    return s.replace("\r\n", "\n")


def country_of(reg_id, version):
    tail = reg_id[len(version) + 1:] if version and reg_id.startswith(version + "-") else reg_id.rsplit("-", 1)[-1]
    return tail.replace("%2A", "*")


class Graph:
    def __init__(self, path):
        self.s = collections.defaultdict(lambda: collections.defaultdict(list))
        self.inv_cases = collections.defaultdict(list)
        for s, p, o in nt.read(path):
            self.s[s][p].append(o)
            if p == VPA + "concerns":
                self.inv_cases[o].append(s)

    def one(self, s, p, default=""):
        v = self.s.get(s, {}).get(p)
        return v[0] if v else default

    def all(self, s, p):
        return self.s.get(s, {}).get(p, [])

    def types(self, s):
        return self.s.get(s, {}).get(RDF_TYPE, [])


def _hist_entry(case, cur):
    """History entry; fields identical to the current authorisation are left out to keep the snapshot small."""
    out = {k: case[k] for k in ("case", "hist", "ein", "status", "issued", "modified", "valid", "holder", "replacedBy")}
    for k in ("note", "restr", "certs"):
        if case is not cur and case[k] != cur.get(k):
            out[k] = case[k]
    return out


def build(eratv_path, labels: Labels):
    g = Graph(eratv_path)
    param_meta = {}

    def org_name(role):
        if not nt.is_iri(role):
            return str(role)
        body = g.one(role, ERA + "roleOf")
        name = g.one(body, FOAF_NAME) or g.one(body, RDFS_LABEL) if body else ""
        if name:
            return str(name)
        m = re.search(r"/(\d+)_([A-Za-z]+)$", role)
        return f"Organisation {m.group(1)}" if m else humanize(role.rsplit("/", 1)[-1])

    def date_of(temporal):
        if not temporal or not nt.is_iri(temporal):
            return ""
        begin = g.one(temporal, TIME + "hasBeginning")
        stamp = g.one(begin, TIME + "inXSDDateTimeStamp") if begin else ""
        if stamp:
            return str(stamp)[:10]
        m = re.search(r"(\d{4}-\d{2}-\d{2})", temporal)
        return m.group(1) if m else ""

    def value(o):
        if isinstance(o, nt.Lit):
            return fmt_literal(o)
        if isinstance(o, nt.BNode):
            return ""
        if o.startswith(ERA + "concepts/") or o.startswith("http://publications.europa.eu/"):
            return labels.concept(o)
        return labels.concept(o)

    def meta(p):
        key = p.rsplit("/", 1)[-1].rsplit("#", 1)[-1]
        if key not in param_meta:
            m = labels.props.get(p, {})
            param_meta[key] = {
                "k": key, "l": labels.prop_label(p), "i": m.get("index", ""),
                "u": labels.unit(m.get("unit", "")), "c": m.get("comment", ""),
            }
            if key in OVERRIDES:
                label, index = OVERRIDES[key]
                param_meta[key]["l"] = label
                param_meta[key]["i"] = param_meta[key]["i"] or index
            param_meta[key]["s"] = section_of(param_meta[key]["i"])
        return key

    def add(store, p, vals):
        vals = [v for v in vals if v != ""]
        if not vals:
            return
        key = meta(p)
        cur = store.setdefault(key, [])
        for v in vals:
            if v not in cur:
                cur.append(v)

    def profile(bp):
        cond = labels.concept(g.one(bp, ERA + "profileLoadConditionMass")) if g.one(bp, ERA + "profileLoadConditionMass") else ""
        dec, dist = g.one(bp, ERA + "profileDeceleration"), g.one(bp, ERA + "profileStoppingDistance")
        bits = [f"{fmt_literal(dec)} m/s²" if dec else "", f"{fmt_literal(dist)} m" if dist else ""]
        return f"{cond}: " * bool(cond) + ", ".join(b for b in bits if b)

    def nested(store, p, node):
        if p == ERA + "axleSpacingDistance":
            parts = [f"{x} = {fmt_literal(g.one(node, ERA + 'axleSpacingDistance' + x.upper()))} m"
                     for x in "abc" if g.one(node, ERA + "axleSpacingDistance" + x.upper())]
            add(store, p, ["; ".join(parts)])
        elif p == ERA + "permissiblePayloadForLineCategory":
            cats = [labels.concept(c) for c in g.all(node, ERA + "permissiblePayload")]
            mass = g.one(node, ERA + "permissiblePayloadMass")
            add(store, p, [f"{', '.join(cats)}: {fmt_literal(mass)} t" if mass else ", ".join(cats)])
        elif p == ERA + "hasBrakingPerformance":
            for q in (ERA + "withBrakedMass", ERA + "withBrakedMassPercentage"):
                add(store, q, [fmt_literal(v) for v in g.all(node, q)])
            for q in (ERA + "emergencyBrakeProfile", ERA + "serviceBrakingProfile"):
                add(store, q, [profile(bp) for bp in sorted(g.all(node, q))])

    def params_of(node, store):
        for p, os in g.s[node].items():
            if p in STRUCTURAL:
                continue
            key = p.rsplit("/", 1)[-1].rsplit("#", 1)[-1]
            if key.startswith(SKIP_PREFIX) or key.endswith("ObjParameter") or key.endswith("DataParameter"):
                continue
            if p in NESTED:
                for o in os:
                    nested(store, p, o)
                continue
            add(store, p, [value(o) for o in os])

    def certificates(node):
        out = []
        for c in g.all(node, ERA + "certificate"):
            raw = str(g.one(c, DCT + "identifier") if nt.is_iri(c) else c).strip()
            for part in re.split(r"\s*[|\n]\s*", raw):
                if part and part.upper() not in ("N/A", "NO DATA", "-") and part not in out:
                    out.append(part)
        return out

    def requirement(eli):
        return str(eli)

    regs = []
    concept_codes = {}
    for node in sorted(s for s, po in g.s.items() if VT in po.get(RDF_TYPE, [])):
        reg_id = node.rsplit("/", 1)[-1]
        version = str(g.one(node, DCT + "identifier")) or re.sub(r"-[A-Za-z%0-9*]+$", "", reg_id)
        type_no = str(g.one(node, ERA + "vehicleTypeNumber")) or "-".join(version.split("-")[:4])
        ms = country_of(reg_id, version)
        alt = [str(x) for x in g.all(node, ERA + "alternativeTypeName")]
        platform = str(g.one(node, ERA + "vehicleTypePlatform"))
        p, cp = {}, {}
        params_of(node, p)
        configs = []
        for ps in g.all(node, ERA + "configDependentParameter"):
            cfg_node = g.one(ps, ERA + "forConfiguration")
            cfg = str(g.one(ps, RDFS_LABEL) or g.one(cfg_node, RDFS_LABEL) or "Main")
            if cfg not in configs:
                configs.append(cfg)
            local = {}
            params_of(ps, local)
            for k, vals in local.items():
                entry = cp.setdefault(k, [])
                found = next((e for e in entry if e[0] == cfg), None)
                if found:
                    found[1].extend(v for v in vals if v not in found[1])
                else:
                    entry.append([cfg, vals])
        # codes (for RINF matching): concept keys of the compatibility-relevant parameters
        codes = {}
        for q in ("gaugingProfile", "energySupplySystem", "trainDetectionSystemType", "etcsEquipmentOnBoardLevel",
                  "protectionLegacySystem", "wheelSetGaugeTransformationMethod", "etcsBaseline",
                  "etcsSystemCompatibility", "vehicleCategory", "vehicleSubCategory"):
            vals = [labels.concept(o) if nt.is_iri(o) else str(o) for o in g.all(node, ERA + q)]
            if vals:
                codes[q] = vals
        for q in ("maximumDesignSpeed",):
            vals = [fmt_literal(v) for ps in g.all(node, ERA + "configDependentParameter") for v in g.all(ps, ERA + q)]
            if vals:
                codes[q] = vals

        cases = []
        for case in g.inv_cases.get(node, []) + [c for c in g.all(node, VPA + "definesCase") if c not in g.inv_cases.get(node, [])]:
            auth = g.one(case, VPA + "constitutes")
            check = g.one(case, ERA + "configDependentCompliance")
            restr = []
            for r in g.all(check, VPA + "withRestriction"):
                cfg = g.one(g.one(r, ERA + "forConfiguration"), RDFS_LABEL)
                for txt in g.all(r, ERA + "nonCodedRestrictions"):
                    text = "\n".join(x.strip() for x in str(txt).split("|") if x.strip())
                    if text:
                        restr.append({"cfg": str(cfg), "t": text})
                for coded in g.all(r, ERA + "codedRestriction"):
                    restr.append({"cfg": str(cfg), "t": labels.concept(coded), "coded": True})
            hid = re.search(r"-(H\d+)-[^-]+$", case)
            ms_iri = g.one(case, ERA + "authorisingMemberState")
            cases.append({
                "case": case.rsplit("/", 1)[-1],
                "hist": hid.group(1) if hid else "",
                "label": str(g.one(case, RDFS_LABEL)),
                "ms": str(ms_iri).replace(COUNTRY, "") if ms_iri else "",
                "area": [str(a) for a in g.all(case, ERA + "areaOfUse")],
                "kind": labels.concept(g.one(case, VPA + "permissionType")) if g.one(case, VPA + "permissionType") else "",
                "method": labels.concept(g.one(case, VPA + "typeRegistrationMethod")) if g.one(case, VPA + "typeRegistrationMethod") else "",
                "ein": str(g.one(auth, DCT + "identifier")),
                "status": str(g.one(auth, VPA + "status")),
                "issued": str(g.one(auth, DCT + "issued"))[:10],
                "modified": str(g.one(auth, DCT + "modified"))[:10],
                "valid": date_of(g.one(auth, VPA + "valid")),
                "holder": org_name(g.one(auth, ERA + "vehicleTypeAuthorisationHolder")) if g.one(auth, ERA + "vehicleTypeAuthorisationHolder") else "",
                "note": str(g.one(auth, RDFS_COMMENT)).strip(),
                "certs": certificates(auth),
                "req": [requirement(x) for x in g.all(check, VPA + "checkedRequirement")],
                "restr": restr,
                "replacedBy": str(g.one(auth, DCT + "isReplacedBy")).rsplit("/", 1)[-1],
            })
        # current first, then history newest first
        cases.sort(key=lambda c: (c["hist"] != "", -int(c["hist"][1:] or 0) if c["hist"] else 0, c["issued"]), reverse=False)
        cur = next((c for c in cases if not c["hist"]), cases[0] if cases else {})
        if cur and not cur.get("ein"):
            cur["ein"] = next((c["ein"] for c in cases if c["ein"]), "")
        ms = cur.get("ms") or ms
        mfr = [org_name(m) for m in g.all(node, ERA + "vehicleTypeManufacturer")]
        regs.append({
            "id": reg_id, "ver": version, "type": type_no, "ms": ms, "msName": COUNTRIES.get(ms, ms),
            "name": (alt[0] if alt else "") or platform or version, "alt": alt, "platform": platform,
            "cat": category(labels.concept(g.one(node, ERA + "vehicleCategory")) if g.one(node, ERA + "vehicleCategory") else type_no[:2]),
            "sub": labels.concept(g.one(node, ERA + "vehicleSubCategory")) if g.one(node, ERA + "vehicleSubCategory") else "",
            "mfr": mfr,
            "status": cur.get("status", ""), "ein": cur.get("ein", ""), "issued": cur.get("issued", ""),
            "modified": max([c["modified"] for c in cases if c["modified"]] or [""]),
            "valid": cur.get("valid", ""), "holder": cur.get("holder", ""), "note": cur.get("note", ""),
            "method": cur.get("method", ""), "kind": cur.get("kind", ""), "area": cur.get("area", []),
            "restr": cur.get("restr", []), "req": cur.get("req", []),
            "certs": sorted(set(certificates(node)) | set(cur.get("certs", []))),
            "hist": [_hist_entry(c, cur) for c in cases],
            "cfgs": configs, "p": p, "cp": cp, "codes": codes,
        })
    params = sorted(param_meta.values(), key=lambda m: (index_key(m["i"]), m["l"]))
    return {"params": params, "regs": regs}
