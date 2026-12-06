# tools/era_kg — ERA knowledge-graph mirror

Library behind [`tools/era_mirror.py`](../era_mirror.py). Architecture, data model and database: [docs/era-data](../../docs/era-data/README.md).

| Module | Role |
|---|---|
| `config.py` | repositories, which ERA server publishes each, namespaces |
| `dump.py` | download a repository as gzip'd N-Triples (HTTP gzip, parallel per named graph, verified on disk) |
| `ntriples.py` | dependency-free, regex-free N-Triples reader (handles multi-MB literals) |
| `labels.py` | labels for properties, concepts and units from ERA-Onto, tolerant of UAT IRI variants |
| `eratv.py` | ERATV graph → one record per registration (type version × member state) |
| `eratv_site.py` | ERATV website public list: type names and versions missing from the graph |
| `eradis.py` | ERADIS documents (projection) for certificate links |
| `rinf.py` | RINF sections of line with aggregated track parameters (two-pass, low memory) |
| `tables.py` | ask-database tables (source of `worker/era_schema.sql`), ERATV and RINF rows; certificate identifier normalisation |
| `d1.py` | batched INSERT writer under D1's statement limit |
| `snapshot.py` | the map's `eratv.json.gz` (interned texts, matched ERADIS documents, deterministic gzip) |
| `publicdata.py` | static files for the public bucket (`latest.json`, versioned folders), ERADIS matching, the local edition's `era-data/*.js` |
| `test_era_kg.py` | `python3 -m unittest discover -s tools/era_kg -p 'test_*.py'` |
