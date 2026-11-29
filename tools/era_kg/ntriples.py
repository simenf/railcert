"""Minimal, dependency-free N-Triples reader (enough for GraphDB exports)."""
import gzip
import re

_TERM = re.compile(
    r'\s*(?:<([^>]*)>|_:(\S+)|"((?:[^"\\]|\\.)*)"(?:\^\^<([^>]*)>|@([A-Za-z0-9-]+))?)'
)
_ESC = re.compile(r'\\(u[0-9A-Fa-f]{4}|U[0-9A-Fa-f]{8}|.)')
_SIMPLE = {"t": "\t", "n": "\n", "r": "\r", "b": "\b", "f": "\f", '"': '"', "'": "'", "\\": "\\"}


def _unescape(s):
    if "\\" not in s:
        return s
    def rep(m):
        x = m.group(1)
        if x[0] in "uU" and len(x) > 1:
            return chr(int(x[1:], 16))
        return _SIMPLE.get(x, x)
    return _ESC.sub(rep, s)


class Lit(str):
    """A literal. Behaves like str; carries datatype / language."""
    __slots__ = ("dt", "lang")

    def __new__(cls, value, dt=None, lang=None):
        o = str.__new__(cls, value)
        o.dt, o.lang = dt, lang
        return o


class BNode(str):
    __slots__ = ()


def _term(m):
    iri, bnode, lit, dt, lang = m.groups()
    if iri is not None:
        return _unescape(iri)
    if bnode is not None:
        return BNode("_:" + bnode)
    return Lit(_unescape(lit), dt, lang)


def parse_line(line):
    line = line.strip()
    if not line or line.startswith("#"):
        return None
    pos, out = 0, []
    for _ in range(3):
        m = _TERM.match(line, pos)
        if not m:
            raise ValueError(f"Bad N-Triples line: {line[:200]}")
        out.append(_term(m))
        pos = m.end()
    return tuple(out)


def read(path):
    """Yield (s, p, o) from a .nt or .nt.gz file."""
    opener = gzip.open if str(path).endswith(".gz") else open
    with opener(path, "rt", encoding="utf-8") as f:
        for line in f:
            t = parse_line(line)
            if t:
                yield t


def is_iri(x):
    return isinstance(x, str) and not isinstance(x, (Lit, BNode))
