# Changelog

Newest first. The top entry sets the version shown in the footer of the map.
Add a new `## x.y.z – date` section for each release, then rebuild the map.

## 1.7.1 – 2026-12-06
- ERATV certificate links to ERADIS and the "where it can run" check now work without a data service: they are precomputed each night and published with the register as static files (data.rail.simenf.com)
- The local edition loads the ERA data from files next to it (`tools/era_data_fetch.py`) and works fully offline
- ERA register data is no longer committed to git; the ask app can search ERATV registrations, their certificates and the indicative RINF check

## 1.7.0 – 2026-11-29
- ERATV register rebuilt on ERA's ERATV knowledge graph: all published parameters (about 130, grouped by the application guide's sections, with parameter numbers, units and per-configuration values), not only the public list
- Browse by registration (type version × member state), version or type; faceted filters on energy supply, gauging, track gauge, ETCS, class B systems, train detection, manufacturer and any parameter
- Authorisation history (earlier authorisations and what changed), restrictions per configuration and the certificates of each registration, linked to ERADIS
- Compare up to 12 registrations side by side, with differences highlighted, a "only differences" switch, a baseline column, shareable links and CSV export; one-click comparisons across member states, with the previous version and across all versions of a type
- Indicative "where it can run" check of a registration against RINF sections of line (gauge, gauging, energy, train detection, train protection)
- Type names and the type versions not yet in ERA's knowledge graph come from the ERATV website's public list, refreshed nightly and marked "website only"
- Our own nightly mirror of ERA's public knowledge graphs (ERATV, ERADIS, RINF, ontology)

## 1.6.0 – 2026-11-23
- Bane NOR Teknisk regelverk (TRV): all books, chapters, appendices, change logs and attachments from trv.banenor.no, downloaded as cleaned, cross-linked pages
- Navigator: TRV under Bane NOR, grouped by subject area and book, with chapters in rulebook order
- Search by requirement ID (for example TRV:07113) in the Navigator and Explorer jumps to the chapter, section and requirement text
- Links between TRV chapters and to their attachments appear as citations; TSIs, EN standards and other documents cited in TRV are linked too
- Task paths for vehicle authorisation, ETCS on-board and trackside CCS now point to the relevant TRV chapters

## 1.5.0 – 2026-11-14
- CSM RA tab: clickable process map of Regulation (EU) 402/2013 with the hazard record and the assessment body alongside
- Each step shows the legal requirement, ERA guidance, practice notes, evidence and linked documents
- Role lens for RU/IM, ECM, manufacturer/applicant and AsBo
- Guided assessment with a decision record saved in the browser, exportable as Markdown or JSON
- "Where this applies" lists: the CCS, LOC&PAS, WAG and SRT TSI points that require CSM RA, and the vehicle authorisation cases under Regulation (EU) 2018/545

## 1.4.0 – 2026-11-14
- Footer with version number, change log, GitHub link and feedback address
- Citation audit: corrected and completed reference links (17,133 links)
- Per-set ERTMS links (Set1–Set4) now open the right specification set
- EU–Switzerland committee decisions mapped to the correct acts
- Wrong downloads replaced (SIS II regulations, ITC decisions)
- Lovdata, ETSI and EUR-Lex links checked and repaired

## 1.3.0 – 2026-11-09
- Vehicle authorisation tab
- System / Light / Dark theme switch

## 1.2.0 – 2026-11-09
- Scan-first Navigator, keyboard access, phone layout

## 1.1.0 – 2026-11-08
- Navigator tab with EU and Norwegian hierarchy and task paths

## 1.0.0 – 2026-11-08
- First release: catalogue, reference map (local and online editions), tools
