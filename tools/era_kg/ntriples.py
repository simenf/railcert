"""Minimal, dependency-free N-Triples reader (enough for GraphDB exports)."""
import gzip
import re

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


def _term_at(line, i):
    """Parse one term starting at line[i] (after whitespace). Returns (term, next index).

    Plain string scanning, no regex: RINF has multi-megabyte WKT literals and a regex over them costs ~190 bytes
    of memory per character.
    """
    n = len(line)
    while i < n and line[i] in " \t":
        i += 1
    c = line[i] if i < n else ""
    if c == "<":
        j = line.index(">", i + 1)
        return _unescape(line[i + 1:j]), j + 1
    if c == "_":
        j = i + 2
        while j < n and line[j] not in " \t":
            j += 1
        return BNode(line[i:j]), j
    if c == '"':
        j = i + 1
        while True:
            j = line.index('"', j)
            k = j - 1
            while line[k] == "\\":
                k -= 1
            if (j - 1 - k) % 2 == 0:  # an even number of backslashes: this quote ends the literal
                break
            j += 1
        value = _unescape(line[i + 1:j])
        j += 1
        dt = lang = None
        if line.startswith("^^<", j):
            e = line.index(">", j + 3)
            dt, j = line[j + 3:e], e + 1
        elif j < n and line[j] == "@":
            e = j + 1
            while e < n and (line[e].isalnum() or line[e] == "-"):
                e += 1
            lang, j = line[j + 1:e], e
        return Lit(value, dt, lang), j
    raise ValueError(f"Bad N-Triples term at {i}: {line[i:i + 80]}")


def parse_line(line):
    line = line.strip()
    if not line or line.startswith("#"):
        return None
    try:
        s, i = _term_at(line, 0)
        p, i = _term_at(line, i)
        o, _ = _term_at(line, i)
    except (ValueError, IndexError) as exc:
        raise ValueError(f"Bad N-Triples line: {line[:200]}") from exc
    return s, p, o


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
