# ERA data: mirror, static files and ask tables

How Railcert gets ERA's register data (ERATV, ERADIS, RINF), keeps it current, and serves it to the **ERATV
register** tab of the reference map and to the **ask app**. Git holds only code: the data lives in Cloudflare.

| Part | Where | What it does |
|---|---|---|
| Mirror | [`tools/era_mirror.py`](../../tools/era_mirror.py), [`tools/era_kg/`](../../tools/era_kg/) | pull → dump → build → publish |
| Nightly job | [`.github/workflows/era-mirror.yml`](../../.github/workflows/era-mirror.yml) | runs the mirror; commits nothing |
| Map data | R2 `railcert-era-public` → `https://data.rail.simenf.com` | static files: ERATV snapshot, RINF per country |
| Ask tables | D1 `railcert-ask` (the ask app's own database) | `eratv_*`, `rinf_sol`, `era_meta` |
| Run state | R2 `railcert-library`, prefix `era-mirror/` (private) | ERADIS/RINF projections, website list, latest raw dumps |
| Route check | [`tools/era_compat.js`](../../tools/era_compat.js) | one copy: inlined into the map, imported by the ask Worker |
| ERATV tab | [`tools/eratv_tab.{html,css,js}`](../../tools/) | UI in both map editions |
| Ask tools | [`worker/src/era.ts`](../../worker/src/era.ts) | `eratv_search`, `eratv_registration`, `eratv_certificates`, `eratv_route_check` |

There is no data API and no second Worker: everything the map needs is precomputed into static files.

---

## 1. Architecture

```mermaid
flowchart LR
  subgraph ERA["ERA sources"]
    UAT[("UAT GraphDB<br/>ERATV-KG · ERADIS-KG")]
    PROD[("Production GraphDB<br/>rinf-plus · ERA-Onto")]
    SITE["ERATV website<br/>public list"]
  end
  subgraph GHA["GitHub Actions · era-mirror.yml (nightly 02:23 UTC)"]
    PULL["pull<br/>previous state"]
    DUMP["dump<br/>ERATV + ontology nightly,<br/>ERADIS + RINF Sundays"]
    BUILD["build<br/>projections, ERADIS matching,<br/>static files, SQL"]
    PUB["publish"]
  end
  subgraph CF["Cloudflare"]
    PRIV[("R2 railcert-library<br/>era-mirror/ (private)")]
    PUBB[("R2 railcert-era-public<br/>data.rail.simenf.com")]
    D1[("D1 railcert-ask<br/>library + ERA tables")]
    ASK["Worker railcert-ask<br/>ask.rail.simenf.com"]
    PAGES["Pages<br/>rail.simenf.com (map code, from git)"]
  end
  UAT & PROD -- SPARQL /statements --> DUMP
  SITE -- 2 form POSTs --> DUMP
  PRIV --> PULL --> BUILD
  DUMP --> BUILD --> PUB
  PUB -- "v/&lt;version&gt;/…, then latest.json" --> PUBB
  PUB -- "eratv.sql, rinf.sql (when changed)" --> D1
  PUB -- state, raw dumps --> PRIV
  PUBB -- "latest.json → eratv.json.gz, rinf/&lt;C&gt;.json.gz" --> MAP["ERATV tab (browser)"]
  PAGES --> MAP
  D1 --> ASK
```

- **Map.** `index.html` (deployed from git by Pages) holds only code. When the ERATV tab opens it reads
  `latest.json`, then that version's `eratv.json.gz`. Certificates already carry their ERADIS matches. "Where it
  can run" loads one country's RINF file and runs `era_compat.js` in the browser.
- **Local edition.** `reference_map.html` loads the same files from `99_Reference_Map/era-data/*.js` (git-ignored,
  written by [`tools/era_data_fetch.py`](../../tools/era_data_fetch.py), which `tools/finalize.sh` runs), so the
  tab works offline. Without them it falls back to `data.rail.simenf.com`.
- **Ask app.** The same registrations, matched certificates and RINF sections are tables in the ask database;
  the four ERA tools query them. Register facts are never cited as `[c:…]`: the answer names the registration
  and links its official ERATV entry.

## 2. Sources

| Repository | Server | Triples (Nov 2026) | Refreshed | Used for |
|---|---|---|---|---|
| ERATV-KG | UAT | 0.94 M | nightly | registrations, ~130 parameters, authorisations, restrictions |
| ERA-Onto | production | 1.7 M | nightly | labels of properties and concepts, ERATV parameter numbers, units |
| ERADIS-KG | UAT | 16.1 M | Sundays | EC declarations, NoBo/DeBo certificates (link targets) |
| rinf-plus | production | 42.9 M | Sundays | sections of line and track parameters (route check) |
| ERATV website list | eratv.era.europa.eu | 4,500 rows | nightly | type names; versions not yet in the graph |

- Servers are set per repository in [`tools/era_kg/config.py`](../../tools/era_kg/config.py) (`MIRRORED`,
  `WEEKLY`). To override one, set `ERA_GRAPH_<REPO>`, e.g. `ERA_GRAPH_ERATV_KG=https://graph.data.era.europa.eu`
  once ERATV reaches production.
- VKM-KG, era-lex and OCR-KG are no longer mirrored (nothing used them). `EVR-KG` and `RINF-KG-2025` return
  HTTP 401.
- The ERATV graph is **test data**. It lacks a type-name field and 967 of the website's versions (mostly Directive
  2016/797). The website list fills both gaps; see §5.

## 3. Keeping it up to date

| Step | Command | Output |
|---|---|---|
| pull | `python3 tools/era_mirror.py pull` | `build/era/state/` from R2 (skipped without credentials) |
| dump | `python3 tools/era_mirror.py dump [--repos A,B] [--weekly auto\|yes\|no]` | `build/era/dumps/*.nt.gz`, `build/era/state/eratv_site.json.gz` |
| build | `python3 tools/era_mirror.py build` | `build/era/public/` (bucket layout), `build/era/sql/{eratv,rinf}.sql`, `build/era/state/{eradis,rinf}.json.gz`, `worker/era_schema.sql`, `99_Reference_Map/era-data/` |
| publish | `python3 tools/era_mirror.py publish [--force-d1]` | R2 and D1, in the order below |
| all | `python3 tools/era_mirror.py all` | the four in order |

**Why "state".** ERADIS and RINF are downloaded only on Sundays, but certificate matching runs every night against
the newest ERATV. `build` saves their projections (ERADIS ~116k documents, RINF ~70k sections, a few MB gzipped)
to `state/`, `publish` uploads them, and the next night's `pull` brings them back.

**Publish order** (a failure at any step leaves the map on the previous complete version):
1. upload `v/<version>/…` (new folder; files cached `immutable` for a year);
2. D1: `era_schema.sql` (idempotent), then `eratv.sql` / `rinf.sql` only if their content changed since the
   published version (`latest.json` → `d1` checksums);
3. upload `latest.json` (cached 5 minutes): the map switches to the new version;
4. upload `state/` and the newest raw dump of each repository downloaded this run (`era-mirror/dumps/<repo>.nt.gz`,
   one copy each, overwritten);
5. delete version folders that dropped out of `latest.json` → `history` (the newest 7 are kept).

The version id is `<date>-<content hash>`: an unchanged register keeps its version and nothing is uploaded.

**Safety**
| Guard | Effect |
|---|---|
| Every gzip part decompressed from disk; line count checked | a corrupt or partial download is retried, never published |
| ERATV or ERA-Onto download fails | the run stops; nothing is rebuilt |
| New register keeps < 80 % of the published graph registrations | build stops; the published version stays |
| ERATV website fetch fails | warning; previous list (from `state/`) kept |
| ERADIS or RINF missing this run | the saved projection is reused |
| D1 dataset loaded as `<table>_new`, then `DROP` + `RENAME` | the ask app never sees a half-loaded table |
| ERA tables have their own names | `worker/scripts/deploy.sh` (library reload) never drops them |
| SQL row over D1's 100 KB statement limit | build fails loudly (no truncation) |
| `latest.json` written last | the map never mixes files from two runs |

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

## 6. Static files (bucket `railcert-era-public`, served at `data.rail.simenf.com`)

```
latest.json                         {"format":1, "version":"2026-12-06-3f9c1e2a7b", "base":"v/2026-12-06-3f9c1e2a7b/",
                                     "eratvUpdatedAt", "eradisUpdatedAt", "rinfUpdatedAt",
                                     "rinf":[{"c":"NOR","n":1234}, …], "files":{name:{bytes,sha256}},
                                     "d1":{"eratv":sha,"rinf":sha}, "history":[{version, files}, …]}
v/<version>/eratv.json.gz           ERATV snapshot (format 3, below)
v/<version>/rinf/<ISO3>.json.gz     {"country","updatedAt","cols":[id,label,im,length_km,op_start,op_end,gauges,
                                     gaugings,energy,tds,etcs,cpw,max_speed],"sections":[[…],…]}
```

Built by [`tools/era_kg/publicdata.py`](../../tools/era_kg/publicdata.py). Files are raw gzip (no
`Content-Encoding`); the tab decompresses them with `DecompressionStream`.

**ERATV snapshot, format 3**

```jsonc
{
  "format": 3,
  "updatedAt": "…", "source": "…/repositories/ERATV-KG", "triples": 942630,
  "site": { "fetchedAt": "…", "records": 4500 }, "eradisMeta": { "updatedAt": "…" },
  "params": [ { "k": "maximumDesignSpeed", "l": "Maximum design speed", "i": "4.1.2.1",
                "s": "General characteristics", "u": "km/h", "c": "…" } ],
  "texts": [ "No traffic on the HSL …" ],            // interned restriction / note texts
  "eradis": [ [kind, ident, title, issued, valid, state, url, bodies] ],   // only matched documents
  "regs": [ { "id", "ver", "type", "ms", "msName", "name", "kgName", "alt", "platform", "cat", "sub", "mfr",
              "status", "ein", "issued", "modified", "valid", "holder", "note": 12, "method", "kind", "area",
              "restr": [["1435mm/…", 7]], "req", "certs", "cm": [[cert index, eradis index]],
              "codes": { "gaugingProfile": ["G1"], … },   // route-check parameters
              "hist", "cfgs", "p", "cp", "site", "src" } ]
}
```

**ERADIS linking** ([`publicdata.match_certs`](../../tools/era_kg/publicdata.py)). Both sides are normalised to
`[A-Z0-9]` only. ERATV's free text is split on separators and phrases like "con fecha", and EC-declaration
patterns are extracted. About 25 % of non-EIN references match.

**Route check** ([`tools/era_compat.js`](../../tools/era_compat.js)) compares, per section of line, five label
sets: track gauge, gauging (EN 15273 containment for G1/GA/GB/GC/G2; national profiles → unknown), energy
(autonomous / hauled handled), train detection (synonyms) and train protection (ETCS level or class B family
match: TBL1+ ≈ TBL, PZB 90 ≈ PZB). A section is fail if any criterion fails, ok only if all pass, otherwise
unknown. It is **indicative**, not the route compatibility check of Directive (EU) 2016/797 Art. 23.
`navigator.py` inlines it into the map as `const ERC={…}`; the Worker imports it (types in `era_compat.d.ts`).

## 7. Ask tables (D1 `railcert-ask`)

Generated from [`tools/era_kg/tables.py`](../../tools/era_kg/tables.py) into
[`worker/era_schema.sql`](../../worker/era_schema.sql). Don't edit `era_schema.sql` by hand.

| Table | Rows (Nov 2026) | Notes |
|---|---|---|
| eratv_regs | 5,438 | 4,471 from the graph + 967 website-only; `json` = the snapshot record (texts by id) |
| eratv_params | ~130 | label, ERATV index, section, unit |
| eratv_values | ~260 k | one row per value (`cfg` '' = type level); `eratv_search` filters on it |
| eratv_texts | ~4 k texts | restrictions and notes, in 40k-character parts (D1's 100 KB statement limit) |
| eratv_codes | | labels of the route-check parameters |
| eratv_certs | | one row per certificate reference matched to an ERADIS document |
| rinf_sol | 69,664 | one row per section of line, track parameters as JSON label arrays |
| era_meta | | `eratv.updatedAt`, `eratv.version`, `eratv.eradisUpdatedAt`, `rinf.updatedAt` |

## 8. Operations

**One-time setup** (Cloudflare dashboard or `wrangler`, with an account that owns `simenf.com`):
```bash
cd worker
npx wrangler r2 bucket create railcert-era-public
npx wrangler r2 bucket domain add railcert-era-public --domain data.rail.simenf.com --zone-id <simenf.com zone id>
npx wrangler r2 bucket cors set railcert-era-public --file ../tools/era_cors.json
npx wrangler d1 execute railcert-ask --env production --remote --file era_schema.sql
```
- `data.rail.simenf.com` needs its own DNS record (the custom-domain command creates it); it takes precedence
  over the `*.rail.simenf.com` wildcard.
- GitHub secrets: `CLOUDFLARE_API_TOKEN` (R2 edit on both buckets, D1 edit), `CLOUDFLARE_ACCOUNT_ID`,
  `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` (an R2 API token for the two buckets).
- Run the workflow once by hand with `weekly = yes`.

**Local run**
```bash
python3 tools/era_mirror.py dump --weekly yes   # ~25 min; ERATV + ontology alone take ~1 min
python3 tools/era_mirror.py build                 # also writes 99_Reference_Map/era-data/ for the local edition
bash worker/scripts/load_local.sh                 # library + ERA tables into the local D1
```
To try the online edition against local files, serve `build/era/public/` and run
`localStorage.setItem('railcert-era-data', 'http://127.0.0.1:8000')` in the map's console.

**Tests**
```bash
python3 -m unittest discover -s tools/era_kg -p 'test_*.py'
```
```bash
(cd worker && npm run typecheck && npm test)   # includes the ERA tools and era_compat.js
```

**Changing things**
| Task | Where |
|---|---|
| Add a D1 table or column | `tables.py` (schema + rows), run `build` to regenerate `era_schema.sql`, update `worker/src/era.ts` |
| Change the static files | `publicdata.py` (+ `FORMAT`), `eratv_tab.js` |
| Point a repository at another server | `config.py` `REPOSITORIES` or `ERA_GRAPH_<REPO>` |
| Refresh ERADIS / RINF nightly instead of Sundays | `config.py` `WEEKLY` |
| Add a facet in the tab | `ER_FACETS` in `tools/eratv_tab.js` |
| Tune the route check | `tools/era_compat.js` + `worker/test/era.test.ts` |
| ERATV reaches production | set `ERA_GRAPH_ERATV_KG`, then drop the website supplement (§5) |

**Known limits**
- ERATV and ERADIS are test (UAT) data, with gaps in parameters, names and versions.
- ERADIS links depend on how ERATV records free-text certificate references.
- The route check compares published labels only; gauging against national profiles is reported as unknown.
- Change detection is by full re-download. Per-graph checksums (an order-independent MD5 sum computed by
  GraphDB, ~30 s for ERATV) could cut nightly downloads further.
