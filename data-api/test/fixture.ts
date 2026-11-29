import schema from "../schema.sql?raw";

export function splitSql(sql: string): string[] {
  return sql.split("\n").map((l) => l.replace(/--.*$/, "")).join("\n").split(/;\s*\n/).map((s) => s.trim()).filter(Boolean);
}

const reg = (id: string, ms: string, extra: Record<string, unknown> = {}) => ({
  id, ver: "11-001-0001-3-003", type: "11-001-0001-3", ms, msName: ms, name: "Euro 4000", alt: [], platform: "Euro 4000",
  cat: "11", sub: "Locomotive", mfr: ["Vossloh"], status: "Active", ein: `${ms}5120150005`, issued: "2023-12-01",
  modified: "2023-12-01", valid: "2010-06-08", holder: "", note: -1, method: "New type", kind: "", area: [], restr: [], req: [],
  certs: ["0474/1/SB/2019/RST/IT/P0017123-T2", "FR5920161001"], hist: [], cfgs: ["Main"],
  p: { gaugingProfile: ["G1"], energySupplySystem: ["AC 25kV-50Hz"], lengthOfVehicle: ["18.9"] },
  cp: { maximumDesignSpeed: [["Main", ["120"]]] }, ...extra,
});

export const REGS = [
  reg("11-001-0001-3-003-BEL", "BEL", { restr: [["1435mm", 0]], note: 1, hist: [{ case: "x-H1", hist: "H1", restr: [["1435mm", 0]] }] }),
  reg("11-001-0001-3-003-FRA", "FRA", { p: { gaugingProfile: ["G1"], energySupplySystem: ["DC 1.5kV"], lengthOfVehicle: ["18.9"] } }),
];

export async function loadFixture(db: D1Database): Promise<void> {
  await db.batch(splitSql(schema).map((s) => db.prepare(s)));
  const del = ["eratv_texts", "eratv_regs", "eratv_values", "eratv_codes", "eratv_certs", "eradis_docs", "rinf_sol", "vkm", "meta", "eratv_params"];
  await db.batch(del.map((t) => db.prepare(`DELETE FROM ${t}`)));
  const ins: D1PreparedStatement[] = [];
  for (const r of REGS) {
    ins.push(db.prepare("INSERT INTO eratv_regs (id, ver, type, ms, ms_name, name, platform, cat, sub, mfr, status, ein, issued, modified, json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(r.id, r.ver, r.type, r.ms, r.msName, r.name, r.platform, r.cat, r.sub, r.mfr.join("; "), r.status, r.ein, r.issued, r.modified, JSON.stringify(r)));
    for (const [k, vals] of Object.entries(r.p)) for (const v of vals as string[])
      ins.push(db.prepare("INSERT INTO eratv_values (reg, k, cfg, v) VALUES (?,?,?,?)").bind(r.id, k, "", v));
    for (const c of r.certs)
      ins.push(db.prepare("INSERT INTO eratv_certs (reg, raw, norm) VALUES (?,?,?)").bind(r.id, c, c.toUpperCase().replace(/[^A-Z0-9]/g, "")));
  }
  ins.push(db.prepare("INSERT INTO eratv_texts (id, part, text) VALUES (0, 0, ?), (0, 1, ?), (1, 0, ?)").bind("No traffic on ", "the HSL.", "Equipped with TBL1+."));
  const codes: [string, string, string][] = [
    ["11-001-0001-3-003-BEL", "wheelSetGaugeTransformationMethod", "1435mm"],
    ["11-001-0001-3-003-BEL", "gaugingProfile", "G1"],
    ["11-001-0001-3-003-BEL", "energySupplySystem", "AC 25kV-50Hz"],
    ["11-001-0001-3-003-BEL", "trainDetectionSystemType", "track circuit"],
    ["11-001-0001-3-003-BEL", "trainDetectionSystemType", "axle counters"],
    ["11-001-0001-3-003-BEL", "protectionLegacySystem", "TBL1+"],
    ["11-001-0001-3-003-BEL", "vehicleSubCategory", "Locomotive"],
  ];
  for (const c of codes) ins.push(db.prepare("INSERT INTO eratv_codes (reg, k, v) VALUES (?,?,?)").bind(...c));
  ins.push(db.prepare("INSERT INTO eradis_docs (iri, kind, ident, norm, title, issued, valid, state, url, bodies) VALUES (?,?,?,?,?,?,?,?,?,?)")
    .bind("http://data.europa.eu/949/evidences/clds/cld-NoBoCert/5088", "Certificate (NoBo/DeBo)", "0474/1/SB/2019/RST/IT/P0017123-T2",
      "04741SB2019RSTITP0017123T2", "Carro SITFA", "2019-12-23", "2019-12-23 – 2026-12-22", "amended",
      "https://eradis.era.europa.eu/interop_docs/NoBoCert/view.aspx?id=5088", "Italcertifer (NoBo)"));
  const sol = (id: string, energy: string[], tds: string[], cpw: string[], km: number) =>
    db.prepare("INSERT INTO rinf_sol (id, label, country, im, length_km, op_start, op_end, tracks, gauges, gaugings, energy, tds, etcs, cpw, line_cats, max_speed) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(id, id, "BEL", "0072_IM", km, "A", "B", 2, JSON.stringify(["1435"]), JSON.stringify(["G1"]), JSON.stringify(energy),
        JSON.stringify(tds), "[]", JSON.stringify(cpw), "[]", 160);
  ins.push(sol("SOL-OK", ["AC 25kV-50Hz"], ["track circuit"], ["TBL1+"], 10));
  ins.push(sol("SOL-DC", ["DC 3kV"], ["track circuit"], ["TBL1+"], 5));
  ins.push(sol("SOL-UNK", [], [], [], 2));
  ins.push(db.prepare("INSERT INTO vkm (iri, code, org, country, status) VALUES (?,?,?,?,?)").bind("x", "AAE", "AAE GmbH", "DEU", "in-use"));
  ins.push(db.prepare("INSERT INTO meta (key, value) VALUES ('manifest', ?)").bind(JSON.stringify({ updatedAt: "2026-11-29T00:00:00Z", endpoint: "https://graph.test" })));
  await db.batch(ins);
}
