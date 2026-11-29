"""Supplement from the live ERATV website (eratv.era.europa.eu) until ERA's production knowledge graph has ERATV.

ERA's knowledge graph (UAT) has no type name and lacks ~1,000 type versions that the website lists. The website's
public list gives, per type version: Type ID, authorisation reference (EIN), Type name, status (area) and last
update. Two plain form POSTs (one per registration regime) return the whole list; no browser needed.
"""
import datetime as dt
import gzip
import html
import http.cookiejar
import json
import os
import re
import tempfile
import urllib.parse
import urllib.request

LIST = "https://eratv.era.europa.eu/Eratv/Home/List"
VIEW = "https://eratv.era.europa.eu/Eratv/Home/View/"
USER_AGENT = "railcert-era-mirror/1.0 (+https://rail.simenf.com)"
REGIMES = {"true": "Directive (EU) 2016/797", "false": "Directive 2008/57/EC"}

_ROW = re.compile(r"<tr[^>]*>\s*(.*?)</tr>", re.S)
_CELL = re.compile(r"<td[^>]*>(.*?)</td>", re.S)
_TAG = re.compile(r"<[^>]+>")


def _clean(s):
    return re.sub(r"\s+", " ", html.unescape(_TAG.sub("", s))).strip()


def parse_list(page, regime):
    rows = []
    for tr in _ROW.findall(page):
        m = re.search(r'href="/Eratv/Home/View/([^"]+)"', tr)
        cells = [_clean(c) for c in _CELL.findall(tr)]
        if not m or len(cells) < 5:
            continue
        status = cells[3]
        rows.append({
            "id": urllib.parse.unquote(m.group(1)), "ein": cells[1], "name": cells[2], "status": status,
            "areas": re.findall(r"\(([^()]*)\)", status), "updated": cells[4], "regime": regime,
        })
    total = re.search(r"Total number of items: <strong>(\d+)", page)
    return rows, int(total.group(1)) if total else None


def fetch(timeout=300):
    jar = http.cookiejar.CookieJar()
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    op.addheaders = [("User-Agent", USER_AGENT)]
    page = op.open(LIST, timeout=timeout).read().decode("utf-8", "replace")
    token = re.search(r'name="__RequestVerificationToken" type="hidden" value="([^"]+)"', page).group(1)
    out = []
    for flag, regime in REGIMES.items():
        form = [("__RequestVerificationToken", token), ("RegistrationRegimeModeViewModel.Is2016Directive", flag)]
        if flag == "true":
            form.append(("RegistrationRegimeModeViewModel.Is2016Directive", "false"))  # the checkbox's hidden twin
        form += [("PagedGrid.PageSize", "20000"), ("PagedGrid.CurrentPage", "1"), ("PagedGrid.NextPage", "1"),
                 ("PageSizeSelector", "20000")]
        page = op.open(LIST, data=urllib.parse.urlencode(form).encode(), timeout=timeout).read().decode("utf-8", "replace")
        rows, total = parse_list(page, regime)
        if total is None or len(rows) != total:
            raise RuntimeError(f"ERATV website ({regime}): parsed {len(rows)} rows, page says {total}")
        out.extend(rows)
    ids = [r["id"] for r in out]
    if len(ids) != len(set(ids)):
        raise RuntimeError("ERATV website returned duplicate Type IDs across regimes")
    return {"fetchedAt": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"), "source": LIST,
            "records": sorted(out, key=lambda r: r["id"])}


def save(data, path):
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path), suffix=".tmp")
    with os.fdopen(fd, "wb") as f:
        f.write(gzip.compress(json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode(), 9, mtime=0))
    os.chmod(tmp, 0o644)
    os.replace(tmp, path)


def load(path):
    try:
        with gzip.open(path, "rt", encoding="utf-8") as f:
            return json.load(f)
    except OSError:
        return None


def merge(proj, site, country_codes):
    """Give knowledge-graph registrations their website type name, and add website-only versions as stubs.

    country_codes: country name -> code as used in registration ids (e.g. 'Germany' -> 'DEU', 'European Union' -> 'EU').
    Returns counts for the build log.
    """
    if not site:
        return {"named": 0, "added": 0}
    by_ver = {}
    for r in proj["regs"]:
        by_ver.setdefault(r["ver"], []).append(r)
    named = added = 0
    for s in site["records"]:
        regs = by_ver.get(s["id"])
        if regs:
            for r in regs:
                if s["name"] and s["name"] != r["name"]:
                    r["kgName"] = r["name"]
                    r["name"] = s["name"]
                    named += 1
                r["site"] = {"status": s["status"], "updated": s["updated"], "regime": s["regime"]}
            continue
        areas = s["areas"] or [""]
        code = country_codes.get(areas[0], areas[0][:3].upper() if areas[0] else "")
        parts = s["id"].split("-")
        proj["regs"].append({
            "id": s["id"], "ver": s["id"], "type": "-".join(parts[:4]), "ms": code, "msName": ", ".join(s["areas"]),
            "name": s["name"] or s["id"], "alt": [], "platform": "", "cat": "", "sub": "", "mfr": [],
            "status": re.sub(r"\s*\([^()]*\)", "", s["status"].split(",")[0]).strip(), "ein": s["ein"],
            "issued": "", "modified": s["updated"], "valid": "", "holder": "", "note": "", "method": "", "kind": "",
            "area": s["areas"], "restr": [], "req": [], "certs": [x.strip() for x in s["ein"].split(",") if x.strip()],
            "hist": [], "cfgs": [], "p": {}, "cp": {}, "codes": {}, "src": "site",
            "site": {"status": s["status"], "updated": s["updated"], "regime": s["regime"]},
        })
        added += 1
    proj["regs"].sort(key=lambda r: r["id"])
    return {"named": named, "added": added}
