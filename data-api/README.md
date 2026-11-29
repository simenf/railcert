# railcert-data — public API over our mirror of ERA's knowledge graphs

A read-only Cloudflare Worker at **https://data.rail.simenf.com** that serves our own copy of ERA's public
knowledge graphs. The ERATV tab of the reference map uses it for ERADIS certificate links and the "where it can
run" check; everything else in that tab works from the snapshot embedded in / served next to the map.

Architecture diagrams, the data model and the full database description: **[docs/era-data](../docs/era-data/README.md)**.

## How the data gets here

`.github/workflows/era-mirror.yml` runs `tools/era_mirror.py` every night:

| Step | What | Where |
|---|---|---|
| `dump` | The ERATV website's public list (`tools/data/eratv_site.json.gz`: type names, versions missing from the graph), then each repository as gzip'd N-Triples (explicit statements) from the ERA server that publishes it (production `graph.data.era.europa.eu` for RINF, ontology, era-lex, OCR; test `graph.uat.data.test-era.europa.eu` for ERATV, ERADIS, VKM — see `tools/era_kg/config.py`) | `build/era/dumps/` |
| `build` | Projections: ERATV registrations, parameters, values, certificates; ERADIS documents; RINF sections of line; VKM | `tools/data/eratv.json.gz`, `build/era/sql/*.sql` |
| `publish` | Dumps → R2 `dumps/<repo>/<date>.nt.gz` + `latest.nt.gz`; SQL → D1 (each table loaded as `<t>_new`, then swapped in) | R2 `railcert-era-mirror`, D1 `railcert-era` |

| Repository | Size (Nov 2026) | Refreshed | Projected into D1 |
|---|---|---|---|
| ERATV-KG | 0.9 M triples | nightly | `eratv_*` |
| ERA-Onto | 1.7 M (production) | nightly | labels for everything |
| VKM-KG | 1.2 M | nightly | `vkm` |
| era-lex | 0.1 M (production) | nightly | raw dump only |
| OCR-KG | 0.3 M (production) | nightly | raw dump only |
| ERADIS-KG | 16 M | Sundays | `eradis_docs` |
| rinf-plus | 42.9 M (production) | Sundays | `rinf_sol` |

`EVR-KG` and `RINF-KG-2025` exist on ERA's server but are not publicly readable, so they are not mirrored.
The schema is generated from `tools/era_kg/tables.py` into `schema.sql`; don't edit it by hand.

## Endpoints (GET, CORS-open, cached for an hour, 120 requests/min per IP)

| Path | |
|---|---|
| `/api/health` | counts and last update |
| `/api/mirror` | manifest of the last mirror run and the run log |
| `/api/mirror/dumps/<repo>/latest.nt.gz` (or `<YYYY-MM-DD>.nt.gz`) | the raw dump |
| `/api/eratv/snapshot` | the map's ERATV snapshot (gzip JSON) |
| `/api/eratv/params` | parameter dictionary (label, ERATV index, section, unit) |
| `/api/eratv/search?q=&ms=&status=&cat=&sub=&p.<param>=<value>&limit=&offset=` | faceted search |
| `/api/eratv/facet?k=<param or ms/status/cat/sub>` | value counts |
| `/api/eratv/family?ver=<version>` or `?type=<type>` | all registrations of a version / type |
| `/api/eratv/registrations/<id>` | one registration, everything we have |
| `/api/eratv/registrations/<id>/certificates` | its certificates matched to ERADIS documents |
| `/api/eratv/registrations/<id>/route-compat?country=<ISO3>` | indicative compatibility with RINF sections of line |
| `/api/eratv/compare?ids=<id>,<id>…` | 2–12 registrations side by side + the parameters that differ |
| `/api/vkm?code=<VKM>` | vehicle keeper marking lookup |

The route check compares published labels for track gauge, gauging, energy supply, train detection and train
protection. It is **indicative only**, not the route compatibility check of Directive (EU) 2016/797 Art. 23.

## Setup, development, tests

```bash
bash scripts/setup.sh          # one-time: R2 bucket + D1 database, then follow its instructions
python3 ../tools/era_mirror.py dump --repos ERATV-KG,ERA-Onto,VKM-KG && python3 ../tools/era_mirror.py build
bash scripts/load_local.sh     # load build/era/sql into the local D1
npm run dev                    # http://127.0.0.1:8787; point the map at it with
                               # localStorage.setItem('railcert-data-api','http://127.0.0.1:8787')
npm run typecheck && npm test
```

Code deploys from `main` through `.github/workflows/deploy-data.yml`.
