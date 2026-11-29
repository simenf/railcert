# ERA data: mirror, database and ERATV register

How Railcert gets ERA's register data (ERATV, ERADIS, RINF, VKM, …), keeps it current, stores it, and serves it to
the **ERATV register** tab of the reference map.

| Part | Where | What it does |
|---|---|---|
| Mirror | [`tools/era_mirror.py`](../../tools/era_mirror.py), [`tools/era_kg/`](../../tools/era_kg/) | download → project → publish |
| Nightly job | [`.github/workflows/era-mirror.yml`](../../.github/workflows/era-mirror.yml) | runs the mirror, commits the snapshot |
| Raw archive | Cloudflare R2 `railcert-era-mirror` | exact copies of ERA's repositories |
| Database | Cloudflare D1 `railcert-era` | query-shaped tables |
| Data API | [`data-api/`](../../data-api/) → `data.rail.simenf.com` | public read-only API over D1 and R2 |
| ERATV tab | [`tools/eratv_tab.{html,css,js}`](../../tools/) | UI in both map editions |

---

## 1. Architecture

```mermaid
flowchart LR
  subgraph ERA["ERA sources"]
    UAT[("UAT GraphDB<br/>graph.uat.data.test-era.europa.eu<br/>ERATV-KG · ERADIS-KG · VKM-KG")]
    PROD[("Production GraphDB<br/>graph.data.era.europa.eu<br/>rinf-plus · ERA-Onto · era-lex · OCR-KG")]
    SITE["ERATV website<br/>eratv.era.europa.eu<br/>public list"]
  end

  subgraph GHA["GitHub Actions · era-mirror.yml (nightly 02:23 UTC)"]
    DUMP["dump<br/>N-Triples, HTTP gzip,<br/>parallel per named graph"]
    BUILD["build<br/>projections"]
    PUB["publish"]
    MAP["build_nav.py<br/>both map editions"]
  end

  subgraph CF["Cloudflare"]
    R2[("R2<br/>railcert-era-mirror<br/>raw dumps · snapshot")]
    D1[("D1<br/>railcert-era<br/>tables")]
    W["Worker railcert-data<br/>data.rail.simenf.com"]
    PAGES["Pages<br/>rail.simenf.com"]
  end

  REPO[("git repo<br/>tools/data/eratv*.json.gz<br/>99_Reference_Map/")]
  UI["ERATV tab<br/>(browser)"]

  UAT & PROD -- SPARQL /statements --> DUMP
  SITE -- 2 form POSTs --> DUMP
  DUMP --> BUILD --> PUB
  BUILD --> MAP --> REPO
  PUB -- dumps --> R2
  PUB -- SQL import --> D1
  REPO -- deploy on push --> PAGES
  D1 --> W
  R2 --> W
  PAGES -- "index.html + data/eratv.json.gz" --> UI
  W -- "JSON: certificates, route check, search" --> UI
```

**Split of work.** Everything the tab needs for browsing, filtering, detail and comparison comes from one static
snapshot (`eratv.json.gz`, ~2.8 MB). Only the two lookups that need large data go to the API: ERADIS certificate links
(116k documents) and the RINF route check (70k sections of line). The local edition embeds the snapshot and still
works offline. Without a network it only loses those two lookups.

## 2. Sources

| Repository | Server | Triples (Nov 2026) | Used for |
|---|---|---|---|
| ERATV-KG | UAT | 0.94 M | registrations, ~130 parameters, authorisations, restrictions |
| ERA-Onto | production | 1.7 M | labels of properties and concepts, ERATV parameter numbers, units |
| ERADIS-KG | UAT | 16.1 M | EC declarations, NoBo/DeBo certificates (link targets) |
| rinf-plus | production | 42.9 M | sections of line and track parameters (route check) |
| VKM-KG | UAT | 1.2 M | vehicle keeper markings |
| era-lex, OCR-KG | production | 0.1 M, 0.3 M | archived raw only |
| ERATV website list | eratv.era.europa.eu | 4,500 rows | type names; versions not yet in the graph |

- Servers are set per repository in [`tools/era_kg/config.py`](../../tools/era_kg/config.py). To override one, set
  `ERA_GRAPH_<REPO>`, e.g. `ERA_GRAPH_ERATV_KG=https://graph.data.era.europa.eu` once ERATV reaches production.
- `EVR-KG` and `RINF-KG-2025` exist on the servers but return HTTP 401, so they are not mirrored.
- The ERATV graph is **test data**. It lacks a type-name field and 967 of the website's versions (mostly Directive
  2016/797). The website list fills both gaps; see §5.

## 3. Keeping it up to date

```mermaid
sequenceDiagram
  autonumber
  participant GH as GitHub Actions (nightly)
  participant ERA as ERA servers + website
  participant R2 as R2
  participant D1 as D1
  participant Git as git main
  participant Pages as Cloudflare Pages

  GH->>ERA: ERATV website list (2 POSTs, ~20 s)
  GH->>ERA: GET /repositories/{repo}/statements?infer=false (gzip)
  Note over GH,ERA: ERADIS-KG and rinf-plus only on Sundays<br/>(or workflow input weekly = yes)
  GH->>GH: build: projections, snapshot, SQL (~2 min, 2.4 GB peak)
  GH->>GH: build_nav.py: both map editions
  alt Cloudflare secrets present and on main
    GH->>R2: dumps/{repo}/{date}.nt.gz + latest.nt.gz, manifest.json, snapshot
    GH->>D1: schema.sql, then {dataset}.sql (load *_new, swap)
    GH->>D1: mirror_runs + meta.manifest
  end
  GH->>Git: commit snapshot + maps (only if changed)
  Git->>Pages: deploy 99_Reference_Map/online
```

| Step | Command | Output |
|---|---|---|
| dump | `python3 tools/era_mirror.py dump [--repos A,B] [--weekly auto\|yes\|no]` | `build/era/dumps/*.nt.gz`, `build/era/manifest.json`, `tools/data/eratv_site.json.gz` |
| build | `python3 tools/era_mirror.py build` | `tools/data/eratv.json.gz` (+ copy in `online/data/`), `build/era/sql/{eratv,eradis,rinf,vkm}.sql`, `data-api/schema.sql` |
| publish | `python3 tools/era_mirror.py publish` | R2 objects, D1 tables, run log |
| all | `python3 tools/era_mirror.py all` | the three in order |

**Download details** ([`dump.py`](../../tools/era_kg/dump.py))
- **HTTP gzip.** The link from ERA's servers runs at about 1.2 MB/s. Requesting gzip makes downloads 4–6× faster
  (~31k vs ~7k triples/s), and the compressed bytes are stored as received.
- **Parallel per graph.** `ERADIS-KG` and `rinf-plus` are fetched one named graph at a time, four in parallel. The
  parts are verified on disk and then concatenated into one multi-member gzip.
- **Timings.** A full run takes about 25 min: ERATV 30 s, ontology 30 s, RINF 8 min, ERADIS 10–16 min.

**Safety**
| Guard | Effect |
|---|---|
| Every gzip part decompressed from disk; line count checked | a corrupt or partial download is retried, never published |
| ERATV or ERA-Onto download fails | the run stops; nothing is rebuilt |
| New ERATV snapshot keeps < 80 % of the previous graph registrations | build stops, previous snapshot kept |
| ERATV website fetch fails | warning; previous `eratv_site.json.gz` kept |
| D1 dataset loaded as `<table>_new`, then `DROP` + `RENAME` | the API never sees a half-loaded table |
| SQL row over D1's 100 KB statement limit | build fails loudly (no truncation) |
| Snapshot gzip written with `mtime=0` | unchanged data gives identical bytes, so there's no commit |

## 4. ERA's ERATV model → our registration

```mermaid
flowchart TB
  VT["era:VehicleType<br/>…/vehicleTypes/11-001-0001-3-003-BEL<br/><i>one per type version × member state</i>"]
  PS["era:VehicleTypeConfigParameterSet"]
  CFG["era:VehicleTypeConfiguration<br/>label e.g. 1435mm/AC 25kV/TBL"]
  CASE["era:VehicleTypeAuthorisationCase<br/>member state, method, area of use<br/>(…-H1, -H2 = earlier cases)"]
  AUTH["era:VehicleTypeAuthorisation<br/>status, EIN, issued, holder,<br/>certificates, replaces/isReplacedBy"]
  CHK["era:VehicleTypeAuthorisationCheck<br/>checked requirements (ELI)"]
  RES["era:VehicleTypeAuthorisationRestriction<br/>non-coded text per configuration"]
  NEST["BrakingPerformance · AxleSpacing ·<br/>PermissiblePayload · CLD"]
  ORG["OrganisationRole → Body<br/>(manufacturer, holder)"]
  SKOS["SKOS concepts<br/>(ERA-Onto labels)"]

  VT -- configDependentParameter --> PS -- forConfiguration --> CFG
  VT -- "~100 direct parameters" --> SKOS
  VT --> NEST
  VT -- vehicleTypeManufacturer --> ORG
  CASE -- vpa:concerns --> VT
  CASE -- vpa:constitutes --> AUTH
  CASE -- configDependentCompliance --> CHK -- withRestriction --> RES -- forConfiguration --> CFG
```

The projection ([`eratv.py`](../../tools/era_kg/eratv.py)) turns each `era:VehicleType` node into one
**registration** record:

| Field | From |
|---|---|
| `id`, `ver`, `type`, `ms` | IRI tail; `dct:identifier`; `era:vehicleTypeNumber`; case `authorisingMemberState` |
| `name` | ERATV website type name → else `alternativeTypeName` → else `vehicleTypePlatform` (graph name kept as `kgName`) |
| `p` | direct parameters, values labelled via ERA-Onto (see below), numbers trimmed, booleans Yes/No |
| `cp` | config-dependent parameters: `{param: [[configuration, [values]], …]}` |
| `status`, `ein`, `issued`, `valid`, `holder`, `restr`, `req`, `certs` | the current case (the one without `-Hn`) |
| `hist` | all cases, current first, then H2, H1 …; fields equal to current are omitted |
| `codes` (D1 only) | labels of the route-check parameters |

**Labels.** The UAT data often uses concept IRIs that the ontology doesn't define as written: an extra register
segment (`…/gaugings/rinf/40` vs `…/gaugings/40`), different case (`passengerTrainset` vs `PassengerTrainset`),
or free text inside the IRI. [`labels.py`](../../tools/era_kg/labels.py) resolves them in this order:
1. the exact IRI;
2. the IRI without the register segment;
3. a case-insensitive match within the same scheme;
4. a readable fallback.

Parameter metadata (label, ERATV index such as `4.7.6`, unit, section) comes from the ontology, with a few
overrides for deprecated `hasX` properties.

## 5. ERATV website supplement

[`eratv_site.py`](../../tools/era_kg/eratv_site.py) reads the public list at `eratv.era.europa.eu/Eratv/Home/List`.
It sends one POST per regime with a page size larger than the list, and needs no browser.
- **Version in both:** all its registrations take the website name; the graph name is kept as `kgName`, and the
  website's status, last update and regime are kept as `site`.
- **Version only on the website** (967): added as a list-data-only registration with `src: "site"` and no parameters.
  The tab marks it "website only" and links to the official entry.

Remove the supplement once ERATV is in ERA's production graph with names.

## 6. Database (D1 `railcert-era`)

Generated from [`tools/era_kg/tables.py`](../../tools/era_kg/tables.py) into
[`data-api/schema.sql`](../../data-api/schema.sql). Don't edit `schema.sql` by hand.

```mermaid
erDiagram
  eratv_regs ||--o{ eratv_values : "reg = id"
  eratv_regs ||--o{ eratv_codes  : "reg = id"
  eratv_regs ||--o{ eratv_certs  : "reg = id"
  eratv_regs }o--o{ eratv_texts  : "json refers to text id"
  eratv_values }o--|| eratv_params : "k"
  eratv_certs  }o--o{ eradis_docs  : "norm = norm"
  eratv_codes  }o--o{ rinf_sol     : "compared in Worker (labels)"

  eratv_regs {
    TEXT id PK "11-001-0001-3-003-BEL"
    TEXT ver "11-001-0001-3-003"
    TEXT type "11-001-0001-3"
    TEXT ms "BEL"
    TEXT name
    TEXT status
    TEXT ein
    TEXT json "full record, texts by id"
  }
  eratv_params {
    TEXT k PK "maximumDesignSpeed"
    TEXT label
    TEXT idx "4.1.2.1"
    TEXT section
    TEXT unit
    INTEGER ord
  }
  eratv_values {
    TEXT reg
    TEXT k
    TEXT cfg "'' = type level"
    TEXT v
  }
  eratv_texts {
    INTEGER id PK
    INTEGER part PK "40k-char parts"
    TEXT text
  }
  eratv_codes {
    TEXT reg
    TEXT k
    TEXT v
  }
  eratv_certs {
    TEXT reg
    TEXT raw "as written in ERATV"
    TEXT norm "A-Z0-9 only"
  }
  eradis_docs {
    TEXT iri PK
    TEXT kind
    TEXT ident
    TEXT norm
    TEXT title
    TEXT valid
    TEXT url
    TEXT bodies
  }
  rinf_sol {
    TEXT id PK
    TEXT country
    REAL length_km
    TEXT gauges "JSON array"
    TEXT gaugings "JSON array"
    TEXT energy "JSON array"
    TEXT tds "JSON array"
    TEXT etcs "JSON array"
    TEXT cpw "JSON array"
    INTEGER max_speed
  }
  vkm {
    TEXT iri PK
    TEXT code
    TEXT org
    TEXT country
    TEXT status
  }
```

Plus `meta` (`manifest` = last run) and `mirror_runs` (one row per published dump).

| Table | Rows (Nov 2026) | Notes |
|---|---|---|
| eratv_regs | 5,438 | 4,471 from the graph + 967 website-only |
| eratv_values | ~260 k | one row per value; index `(k, v)` serves facets and `p.<param>=` search |
| eratv_texts | ~4 k texts | restrictions and notes, split to stay under D1's 100 KB statement limit |
| eratv_certs | ~10 k | candidate identifiers extracted from free text (EC declarations, NoBo numbers) |
| eradis_docs | 115,916 | EC declarations, NoBo/DeBo certificates, ERADIS documents |
| rinf_sol | 69,664 | one row per section of line, track parameters aggregated as label sets |
| vkm | 5,030 | |

**ERADIS linking.** Both sides are normalised to `[A-Z0-9]` only. ERATV's free text is split on separators and
phrases like "con fecha", and EC-declaration patterns are extracted. About 25 % of non-EIN references match.

**Route check** ([`data-api/src/compat.ts`](../../data-api/src/compat.ts)) compares, per section of line, five
label sets: track gauge, gauging (EN 15273 containment for G1/GA/GB/GC/G2; national profiles → unknown), energy
(autonomous / hauled handled), train detection (synonyms) and train protection (ETCS level or class B family
match: TBL1+ ≈ TBL, PZB 90 ≈ PZB). A section is fail if any criterion fails, ok only if all pass, otherwise
unknown. It is **indicative**, not the route compatibility check of Directive (EU) 2016/797 Art. 23.

## 7. R2 layout (`railcert-era-mirror`)

```
dumps/<repo>/<YYYY-MM-DD>.nt.gz   one per published run (explicit statements, N-Triples, gzip)
dumps/<repo>/latest.nt.gz         copy of the newest
snapshots/eratv.json.gz           the map's ERATV snapshot
manifest.json                     endpoints, per-repo triples / bytes / sha256 / fetchedAt of the last run
```

The bucket is private; dumps are served through `GET /api/mirror/dumps/<repo>/<file>`.

## 8. Snapshot format (`eratv.json.gz`, format 2)

```jsonc
{
  "format": 2,
  "updatedAt": "…", "source": "…/repositories/ERATV-KG", "triples": 942630,
  "site": { "fetchedAt": "…", "records": 4500 },
  "params": [ { "k": "maximumDesignSpeed", "l": "Maximum design speed", "i": "4.1.2.1",
                "s": "General characteristics", "u": "km/h", "c": "…" } ],
  "texts": [ "No traffic on the HSL …" ],            // interned restriction / note texts
  "regs": [ { "id", "ver", "type", "ms", "msName", "name", "kgName", "alt", "platform", "cat", "sub", "mfr",
              "status", "ein", "issued", "modified", "valid", "holder", "note": 12, "method", "kind", "area",
              "restr": [["1435mm/…", 7]], "req", "certs", "hist", "cfgs", "p", "cp", "site", "src" } ]
}
```

| Edition | How the tab gets it |
|---|---|
| local `reference_map.html` | embedded as base64 gzip (`ERATV_GZIP_B64`) |
| online `index.html` | `fetch('data/eratv.json.gz')` when the tab is first opened; `_headers` caches `/data/*` for 1 h |

The tab calls the API at `https://data.rail.simenf.com`. For development, point it at a local Worker with
`localStorage.setItem('railcert-data-api', 'http://127.0.0.1:8792')`.

## 9. Operations

**One-time setup:** see [`data-api/README.md`](../../data-api/README.md#setup-development-tests).
- Run `scripts/setup.sh`.
- Put the D1 id into `wrangler.jsonc` → `env.production`.
- Add the GitHub secrets `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `R2_ACCESS_KEY_ID` and
  `R2_SECRET_ACCESS_KEY`.
- Run the workflow once with `weekly = yes`.

**Local run**
```bash
python3 tools/era_mirror.py dump --repos ERATV-KG,ERA-Onto,VKM-KG   # add ERADIS-KG,rinf-plus for everything
python3 tools/era_mirror.py build && python3 tools/build_nav.py
bash data-api/scripts/load_local.sh && (cd data-api && npm run dev)
```

**Tests**
```bash
python3 -m unittest discover -s tools/era_kg -p 'test_*.py'
```
```bash
(cd data-api && npm run typecheck && npm test)
```

**Changing things**
| Task | Where |
|---|---|
| Add a D1 table or column | `tables.py` (schema + rows), run `build` to regenerate `schema.sql`, update `data-api/src/api.ts` |
| Point a repository at another server | `config.py` `REPOSITORIES` or `ERA_GRAPH_<REPO>` |
| Refresh ERADIS / RINF nightly instead of Sundays | `config.py` `WEEKLY` |
| Add a facet in the tab | `ER_FACETS` in `tools/eratv_tab.js` |
| Tune the route check | `data-api/src/compat.ts` + `test/compat.test.ts` |
| ERATV reaches production | set `ERA_GRAPH_ERATV_KG`, then drop the website supplement (§5) |

**Known limits**
- ERATV and ERADIS are test (UAT) data, with gaps in parameters, names and versions.
- ERADIS links depend on how ERATV records free-text certificate references.
- The route check compares published labels only; gauging against national profiles is reported as unknown.
- Change detection is by full re-download. Per-graph checksums (an order-independent MD5 sum computed by
  GraphDB, ~30 s for ERATV) could cut nightly downloads further.
