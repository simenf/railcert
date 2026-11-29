"""Human-readable labels for ERA concepts, properties and units.

The UAT data often points at concept IRIs that the ontology does not define, with an extra
register segment, e.g. ``concepts/gaugings/rinf/40`` where the scheme defines ``concepts/gaugings/40``.
``Labels.concept`` resolves: exact IRI -> IRI without the register segment -> a readable fallback.
"""
import re
from urllib.parse import unquote

from .config import ERA, RDFS_LABEL, SKOS
from . import ntriples as nt

CONCEPTS = ERA + "concepts/"
_REGISTER_SEGMENTS = ("rinf", "eratv", "harmonised", "evr", "Rinf", "Eratv")

UNITS = {
    "KiloM-PER-HR": "km/h", "M-PER-SEC2": "m/s²", "MilliM": "mm", "M": "m", "KiloM": "km", "KiloGM": "kg",
    "TONNE": "t", "TON_Metric": "t", "KiloN": "kN", "N": "N", "A": "A", "V": "V", "KiloV": "kV", "KiloW": "kW",
    "MegaW": "MW", "DeciB": "dB", "DeciB_A": "dB(A)", "DEG_C": "°C", "PERCENT": "%", "MIN": "min", "SEC": "s",
    "HR": "h", "MilliM-PER-M": "mm/m", "PER-MIL": "‰", "M-PER-SEC": "m/s", "KiloJ": "kJ", "MegaJ": "MJ",
    "GM-PER-MIN": "g/min", "KiloGM-PER-MIN": "kg/min", "OHM": "Ω", "HZ": "Hz", "UNITLESS": "",
}


def humanize(tail):
    """'passengerTrainset' -> 'Passenger trainset', 'Level_2' -> 'Level 2', '550%20mm' -> '550 mm'."""
    t = unquote(tail).replace("_", " ").strip()
    camel = " " not in t
    t = re.sub(r"(?<=[a-z])(?=[A-Z])", " ", t)
    words = t.split(" ") if camel else [t]
    # camelCase words after the first become lower case; acronyms (TBL, DC, ETCS) stay as they are
    words = [w if i == 0 or not re.fullmatch(r"[A-Z][a-z]+", w) else w.lower() for i, w in enumerate(words)]
    t = " ".join(words)
    if t and t[0].islower() and not re.match(r"^[a-z]\b", t):
        t = t[0].upper() + t[1:]
    return re.sub(r"\s+", " ", t)


def concept_key(iri):
    """Stable comparable code for a concept, e.g. 'gaugings/40' for both .../gaugings/rinf/40 and .../gaugings/40."""
    if not iri.startswith(CONCEPTS):
        return iri
    parts = iri[len(CONCEPTS):].split("/")
    if len(parts) > 2 and parts[1] in _REGISTER_SEGMENTS:
        parts = [parts[0]] + parts[2:]
    return "/".join(parts)


class Labels:
    def __init__(self):
        self.label = {}
        self.props = {}

    def ingest(self, path, *, props=True):
        """Read labels (and, if props, property metadata) from an N-Triples dump."""
        want = {RDFS_LABEL, SKOS + "prefLabel", ERA + "eratvIndex", ERA + "unitOfMeasure", ERA + "rinfIndex",
                "http://www.w3.org/2000/01/rdf-schema#comment", SKOS + "notation"}
        for s, p, o in nt.read(path):
            if p not in want:
                continue
            if p in (RDFS_LABEL, SKOS + "prefLabel"):
                lang = getattr(o, "lang", None)
                if lang in (None, "en") and (s not in self.label or p == SKOS + "prefLabel" and lang == "en"):
                    self.label[s] = str(o)
            elif props and s.startswith(ERA) and "/" not in s[len(ERA):]:
                meta = self.props.setdefault(s, {})
                key = {ERA + "eratvIndex": "index", ERA + "unitOfMeasure": "unit", ERA + "rinfIndex": "rinf",
                       "http://www.w3.org/2000/01/rdf-schema#comment": "comment"}.get(p)
                if key and key not in meta:
                    meta[key] = str(o)

    def _ci(self):
        """Case-insensitive index: '<scheme>/<tail lower>' -> label, for data that writes passengerTrainset
        where the scheme defines PassengerTrainset."""
        if not hasattr(self, "_ci_index"):
            self._ci_index = {}
            for iri, label in self.label.items():
                if iri.startswith(CONCEPTS):
                    key = concept_key(iri)
                    scheme, _, tail = key.partition("/")
                    self._ci_index.setdefault(f"{scheme}/{unquote(tail).lower()}", label)
        return self._ci_index

    def concept(self, iri):
        if iri in self.label:
            return self.label[iri]
        if iri.startswith(CONCEPTS):
            key = concept_key(iri)
            if CONCEPTS + key in self.label:
                return self.label[CONCEPTS + key]
            scheme, _, tail = key.partition("/")
            hit = self._ci().get(f"{scheme}/{unquote(tail).lower()}")
            if hit:
                return hit
            # free text in the IRI itself (legacy ERATV codes); the tail may contain '/'
            text = humanize(tail) if "/" not in unquote(tail) else unquote(tail)
            return re.sub(r"\s+-\s+This code shall not (?:to )?be used after (\S+)", r" (legacy code, not used after \1)", text, flags=re.I)
        if iri.startswith("http://publications.europa.eu/resource/authority/country/"):
            return iri.rsplit("/", 1)[-1]
        return self.label.get(iri) or humanize(iri.rstrip("/").rsplit("/", 1)[-1])

    def prop_label(self, iri):
        return self.label.get(iri) or humanize(iri.rsplit("/", 1)[-1].rsplit("#", 1)[-1])

    def unit(self, iri):
        if not iri:
            return ""
        tail = iri.rstrip("/").rsplit("/", 1)[-1]
        return UNITS.get(tail, self.label.get(iri) or tail)
