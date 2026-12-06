"""Unit tests for the ERA mirror projections. Run: python3 -m unittest discover -s tools/era_kg -p 'test_*.py'"""
import gzip
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from era_kg import eratv, eratv_site, ntriples, publicdata, snapshot, tables  # noqa: E402
from era_kg.d1 import SqlFile  # noqa: E402
from era_kg.labels import Labels, concept_key, humanize  # noqa: E402
from era_kg.tables import cert_candidates, norm_ident  # noqa: E402

E = "http://data.europa.eu/949/"
NT = f"""
<{E}maximumDesignSpeed> <{E}eratvIndex> "4.1.2.1" .
<{E}maximumDesignSpeed> <http://www.w3.org/2000/01/rdf-schema#label> "Maximum design speed"@en .
<{E}maximumDesignSpeed> <{E}unitOfMeasure> <http://qudt.org/vocab/unit/KiloM-PER-HR> .
<{E}gaugingProfile> <http://www.w3.org/2000/01/rdf-schema#label> "Gauging profile" .
<{E}gaugingProfile> <{E}eratvIndex> "4.2.1" .
<{E}concepts/gaugings/40> <http://www.w3.org/2004/02/skos/core#prefLabel> "G1"@en .
<{E}vehicleTypes/11-001-0001-3-003-BEL> <http://www.w3.org/1999/02/22-rdf-syntax-ns#type> <{E}VehicleType> .
<{E}vehicleTypes/11-001-0001-3-003-BEL> <http://purl.org/dc/terms/identifier> "11-001-0001-3-003" .
<{E}vehicleTypes/11-001-0001-3-003-BEL> <{E}vehicleTypeNumber> "11-001-0001-3" .
<{E}vehicleTypes/11-001-0001-3-003-BEL> <{E}vehicleTypePlatform> "Euro 4000" .
<{E}vehicleTypes/11-001-0001-3-003-BEL> <{E}gaugingProfile> <{E}concepts/gaugings/rinf/40> .
<{E}vehicleTypes/11-001-0001-3-003-BEL> <{E}hasFlangeLubricationFitted> "true"^^<http://www.w3.org/2001/XMLSchema#boolean> .
<{E}vehicleTypes/11-001-0001-3-003-BEL> <{E}configDependentParameter> <{E}ps/1> .
<{E}ps/1> <{E}forConfiguration> <{E}cfg/1> .
<{E}cfg/1> <http://www.w3.org/2000/01/rdf-schema#label> "1435mm" .
<{E}ps/1> <{E}maximumDesignSpeed> "120.0"^^<http://www.w3.org/2001/XMLSchema#decimal> .
<{E}vehicleTypes/authorisations/cases/11-001-0001-3-003-BEL> <http://w3id.org/vpa#concerns> <{E}vehicleTypes/11-001-0001-3-003-BEL> .
<{E}vehicleTypes/authorisations/cases/11-001-0001-3-003-BEL> <{E}authorisingMemberState> <http://publications.europa.eu/resource/authority/country/BEL> .
<{E}vehicleTypes/authorisations/cases/11-001-0001-3-003-BEL> <http://w3id.org/vpa#constitutes> <{E}auth/cur> .
<{E}vehicleTypes/authorisations/cases/11-001-0001-3-003-BEL> <{E}configDependentCompliance> <{E}chk/cur> .
<{E}auth/cur> <http://w3id.org/vpa#status> "Active" .
<{E}auth/cur> <http://purl.org/dc/terms/identifier> "BE5120150005" .
<{E}auth/cur> <http://purl.org/dc/terms/issued> "2023-12-01T07:38:04" .
<{E}chk/cur> <http://w3id.org/vpa#withRestriction> <{E}r/1> .
<{E}r/1> <{E}forConfiguration> <{E}cfg/1> .
<{E}r/1> <{E}nonCodedRestrictions> "No HSL.|Only lines allowed by the IM." .
<{E}vehicleTypes/authorisations/cases/11-001-0001-3-003-H1-BEL> <http://w3id.org/vpa#concerns> <{E}vehicleTypes/11-001-0001-3-003-BEL> .
<{E}vehicleTypes/authorisations/cases/11-001-0001-3-003-H1-BEL> <http://w3id.org/vpa#constitutes> <{E}auth/h1> .
<{E}auth/h1> <http://w3id.org/vpa#status> "Active" .
<{E}auth/h1> <http://purl.org/dc/terms/issued> "2016-11-04T12:06:07+02:00" .
<{E}auth/h1> <http://purl.org/dc/terms/isReplacedBy> <{E}auth/cur> .
<{E}auth/h1> <{E}certificate> "BS-PR-2008-01-06" .
"""


class Helpers(unittest.TestCase):
    def test_ntriples_literals(self):
        s, p, o = ntriples.parse_line('<a> <b> "x \\"y\\"\\nz"@en .')
        self.assertEqual(str(o), 'x "y"\nz')
        self.assertEqual(o.lang, "en")
        _, _, o = ntriples.parse_line('<a> <b> "1.5"^^<http://www.w3.org/2001/XMLSchema#decimal> .')
        self.assertTrue(o.dt.endswith("decimal"))

    def test_concept_key_and_humanize(self):
        self.assertEqual(concept_key(E + "concepts/gaugings/rinf/40"), "gaugings/40")
        self.assertEqual(humanize("passengerTrainset"), "Passenger trainset")
        self.assertEqual(humanize("550%20mm"), "550 mm")

    def test_literal_formatting(self):
        self.assertEqual(eratv.fmt_literal(ntriples.Lit("85142.0")), "85142")
        self.assertEqual(eratv.fmt_literal(ntriples.Lit("16.66666666666666666666666667")), "16.667")
        self.assertEqual(eratv.fmt_literal(ntriples.Lit("true", "http://www.w3.org/2001/XMLSchema#boolean")), "Yes")
        self.assertEqual(eratv.fmt_literal(ntriples.Lit("6.1E-1")), "0.61")

    def test_sections(self):
        self.assertEqual(eratv.section_of("4.13.1.4"), "Control-command: ETCS and train protection")
        self.assertEqual(eratv.section_of("4.7.5 | 4.7.7"), "Braking")
        self.assertEqual(eratv.section_of(""), "Other parameters")

    def test_cert_candidates(self):
        c = cert_candidates("Subsistema Material rodante: ES/00000A88269972/2024/000008 con fecha 22/11/2024")
        self.assertIn(norm_ident("ES/00000A88269972/2024/000008"), c)
        c = cert_candidates("0893/1/SB/2021/RST/DE EN/1748.3|0893/4/SD/2021/RST/DE EN/1749.3")
        self.assertIn("08931SB2021RSTDEEN17483", c)
        self.assertIn("08934SD2021RSTDEEN17493", c)
        self.assertEqual(cert_candidates("N/A"), [])


class WebsiteSupplement(unittest.TestCase):
    PAGE = """<p class="Matches">Total number of items: <strong>2</strong></p><table><tbody>
    <tr class="Even"><td><a href="/Eratv/Home/View/13-154-0001-8-001" target="_blank">13-154-0001-8-001</a></td>
      <td>DK5920200006</td><td>DSB IC3</td><td>Active (Denmark)</td><td>2022-02-22</td></tr>
    <tr class="Hover"><td><a href="/Eratv/Home/View/11-001-0004-7-001-001">11-001-0004-7-001-001</a></td>
      <td>EU8020230001</td><td>Euro 4000 &amp; co</td><td>Valid (European Union)</td><td>2026-01-02</td></tr>
    </tbody></table>"""

    def test_parse_and_merge(self):
        rows, total = eratv_site.parse_list(self.PAGE, "Directive (EU) 2016/797")
        self.assertEqual((len(rows), total), (2, 2))
        self.assertEqual(rows[1]["name"], "Euro 4000 & co")
        self.assertEqual(rows[1]["areas"], ["European Union"])
        proj = {"regs": [{"id": "13-154-0001-8-001-DNK", "ver": "13-154-0001-8-001", "name": "MFA-FF-MFB"}]}
        counts = eratv_site.merge(proj, {"records": rows}, {"European Union": "EU", "Denmark": "DNK"})
        self.assertEqual(counts, {"named": 1, "added": 1})
        kg, stub = proj["regs"][1], proj["regs"][0]
        self.assertEqual((kg["name"], kg["kgName"]), ("DSB IC3", "MFA-FF-MFB"))
        self.assertEqual((stub["src"], stub["ms"], stub["status"], stub["type"]), ("site", "EU", "Valid", "11-001-0004-7"))


class Projection(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.path = os.path.join(self.tmp.name, "t.nt.gz")
        with gzip.open(self.path, "wt", encoding="utf-8") as f:
            f.write(NT.strip() + "\n")

    def tearDown(self):
        self.tmp.cleanup()

    def test_registration(self):
        labels = Labels()
        labels.ingest(self.path)
        proj = eratv.build(self.path, labels)
        self.assertEqual(len(proj["regs"]), 1)
        r = proj["regs"][0]
        self.assertEqual((r["ver"], r["type"], r["ms"], r["name"]), ("11-001-0001-3-003", "11-001-0001-3", "BEL", "Euro 4000"))
        self.assertEqual(r["p"]["gaugingProfile"], ["G1"])            # label via the register-less concept IRI
        self.assertEqual(r["p"]["hasFlangeLubricationFitted"], ["Yes"])
        self.assertEqual(r["cp"]["maximumDesignSpeed"], [["1435mm", ["120"]]])
        self.assertEqual(r["status"], "Active")
        self.assertEqual(r["ein"], "BE5120150005")
        self.assertEqual(r["restr"], [{"cfg": "1435mm", "t": "No HSL.\nOnly lines allowed by the IM."}])
        self.assertEqual([h["hist"] for h in r["hist"]], ["", "H1"])
        self.assertEqual(r["hist"][1]["certs"], ["BS-PR-2008-01-06"])
        params = {p["k"]: p for p in proj["params"]}
        self.assertEqual(params["maximumDesignSpeed"]["u"], "km/h")
        self.assertEqual(params["hasFlangeLubricationFitted"]["l"], "Flange lubrication fitted")

    def test_snapshot_is_deterministic(self):
        labels = Labels()
        labels.ingest(self.path)
        compact = snapshot.compact(eratv.build(self.path, labels), {"updatedAt": "x"}, [])
        self.assertIn("codes", compact["regs"][0])
        self.assertEqual(compact["eradis"], [])
        self.assertEqual(compact["texts"][compact["regs"][0]["restr"][0][1]], "No HSL.\nOnly lines allowed by the IM.")
        a, b = os.path.join(self.tmp.name, "a.gz"), os.path.join(self.tmp.name, "b.gz")
        snapshot.write_gz(compact, a)
        snapshot.write_gz(compact, b)
        self.assertEqual(open(a, "rb").read(), open(b, "rb").read())
        self.assertEqual(json.loads(gzip.open(a).read())["format"], 3)


ERADIS = [{"iri": "d1", "kind": "EC declaration", "ident": "ES/00000A88269972/2024/000008",
           "norm": norm_ident("ES/00000A88269972/2024/000008"), "title": "RST", "issued": "2024-11-22", "valid": "",
           "state": "Valid", "url": "https://eradis.era.europa.eu/x", "bodies": ""},
          {"iri": "d2", "kind": "Certificate", "ident": "OTHER/1/2", "norm": "OTHER12", "title": "", "issued": "",
           "valid": "", "state": "", "url": "", "bodies": ""}]


class PublicData(unittest.TestCase):
    def proj(self):
        return {"params": [], "regs": [
            {"id": "a", "certs": ["Subsistema: ES/00000A88269972/2024/000008 con fecha 22/11/2024", "N/A"]},
            {"id": "b", "certs": []}]}

    def test_match_certs_keeps_only_matched_documents(self):
        proj = self.proj()
        docs = publicdata.match_certs(proj, ERADIS)
        self.assertEqual([d["iri"] for d in docs], ["d1"])
        self.assertEqual(proj["regs"][0]["cm"], [[0, 0]])
        self.assertEqual(proj["regs"][1]["cm"], [])

    def test_versions_are_content_addressed_and_history_is_kept(self):
        with tempfile.TemporaryDirectory() as d:
            files, countries = publicdata.build_files({"regs": []}, [
                {"id": "s1", "label": "A-B", "country": "NOR", "im": "BN", "length_km": 1.5, "op_start": "A", "op_end": "B",
                 "gauges": ["1435"], "gaugings": ["GC"], "energy": [], "tds": [], "etcs": [], "cpw": [], "max_speed": 80}],
                {"updatedAt": "t"})
            self.assertEqual(sorted(files), ["eratv", "rinf/NOR"])
            self.assertEqual(countries, [{"c": "NOR", "n": 1}])
            first = publicdata.write_version(d, files, {}, None)
            again = publicdata.write_version(d, files, {}, first)
            self.assertEqual(first["version"], again["version"])
            self.assertEqual(len(again["history"]), 1)
            files2, _ = publicdata.build_files({"regs": [{"id": "x"}]}, [], None)
            second = publicdata.write_version(d, files2, {}, again)
            self.assertNotEqual(second["version"], first["version"])
            self.assertEqual([h["version"] for h in second["history"]], [second["version"], first["version"]])
            out, latest = publicdata.write_local(d, d)
            self.assertTrue(open(os.path.join(out, "eratv.js")).read().startswith("window.ERA_DATA"))
            self.assertIn('"version"', open(os.path.join(out, "index.js")).read())

    def test_d1_rows_carry_matches(self):
        proj = self.proj()
        for r in proj["regs"]:
            r.update({"ver": "v", "type": "t", "ms": "ESP", "msName": "Spain", "name": "n", "platform": "", "cat": "",
                      "sub": "", "mfr": [], "status": "Valid", "ein": "", "issued": "", "modified": "", "p": {}, "cp": {},
                      "codes": {}, "restr": [], "note": "", "hist": []})
        docs = publicdata.match_certs(proj, ERADIS)
        with tempfile.TemporaryDirectory() as d:
            sql = SqlFile(os.path.join(d, "e.sql"))
            tables.eratv_rows(proj, docs, {"updatedAt": "t"}, sql)
            sql.close()
            text = open(sql.path, encoding="utf-8").read()
            self.assertIn("INSERT INTO eratv_certs_new", text)
            self.assertIn("ES/00000A88269972/2024/000008", text)
            self.assertIn("ALTER TABLE eratv_certs_new RENAME TO eratv_certs;", text)
            self.assertIn("'eratv.updatedAt'", text)


if __name__ == "__main__":
    unittest.main()
