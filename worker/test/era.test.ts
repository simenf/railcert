import { beforeAll, describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import eraSchema from "../era_schema.sql?raw";
import { runTool, TOOL_SCHEMAS, type ToolContext } from "../src/tools";
import type { Env } from "../src/env";
import * as ERC from "../../tools/era_compat.js";
import type { Section } from "../../tools/era_compat.js";
import { splitSql } from "./fixture";

const ctx = (): ToolContext => ({ env: env as unknown as Env, seen: new Map(), texts: new Map() });
const call = async (name: string, args: Record<string, unknown>) => {
  const r = await runTool(ctx(), name, JSON.stringify(args));
  return { ...r, json: JSON.parse(r.result) };
};

const REG = {
  id: "11-001-0001-3-003-NOR", ver: "11-001-0001-3-003", type: "11-001-0001-3", ms: "NOR", msName: "Norway", name: "Euro 4000",
  status: "Valid", ein: "NO5120150005", restr: [["1435mm", 0]], note: -1, src: undefined,
  p: { gaugingProfile: ["G1"], maximumDesignSpeed: ["120"] }, cp: { energySupplySystem: [["1435mm", ["AC 15kV-16.7Hz"]]] },
  codes: { wheelSetGaugeTransformationMethod: ["1435mm"], gaugingProfile: ["G1"], energySupplySystem: ["AC 15kV-16.7Hz"],
    trainDetectionSystemType: ["track circuit"], protectionLegacySystem: ["ATC-2"] },
  certs: ["EC declaration NO/0000123456789/2024/000001", "QMS 2250/8/SD/RST"],
  hist: [{ hist: "" }, { hist: "H1", status: "Withdrawn", restr: [["1435mm", 0]] }],
};

beforeAll(async () => {
  const db = env.DB;
  await db.batch(splitSql(eraSchema).map((s) => db.prepare(s)));
  await db.batch([
    db.prepare("INSERT INTO era_meta (k, v) VALUES ('eratv.updatedAt', '2026-12-05T02:30:00+00:00'), ('rinf.updatedAt', '2026-11-29T02:30:00+00:00')"),
    db.prepare("INSERT INTO eratv_params (k, label, idx, section, unit, comment, ord) VALUES ('gaugingProfile','Gauging profile','4.2.1','Gauge','','',0), ('maximumDesignSpeed','Maximum design speed','4.1.2.1','Performance','km/h','',1), ('energySupplySystem','Energy supply system','4.6.1','Energy','','',2)"),
    db.prepare("INSERT INTO eratv_regs (id, ver, type, ms, ms_name, name, platform, cat, sub, mfr, status, ein, issued, modified, json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(REG.id, REG.ver, REG.type, "NOR", "Norway", "Euro 4000", "Euro 4000", "Locomotives", "Electric locomotive", "Stadler", "Valid", REG.ein, "2024-01-01", "2024-02-01", JSON.stringify(REG)),
    db.prepare("INSERT INTO eratv_texts (id, part, text) VALUES (0, 0, 'Not on lines with ATC-2 version < 2.')"),
    db.prepare("INSERT INTO eratv_values (reg, k, cfg, v) VALUES (?, 'gaugingProfile', '', 'G1'), (?, 'maximumDesignSpeed', '', '120')").bind(REG.id, REG.id),
    db.prepare("INSERT INTO eratv_certs (reg, cert, raw, kind, ident, title, issued, valid, state, url, bodies) VALUES (?,0,?,?,?,?,?,?,?,?,?)")
      .bind(REG.id, REG.certs[0], "EC declaration", "NO/0000123456789/2024/000001", "RST", "2024-01-10", "", "Valid", "https://eradis.era.europa.eu/x", "Notified body (NoBo)"),
    db.prepare("INSERT INTO rinf_sol (id, label, country, im, length_km, op_start, op_end, tracks, gauges, gaugings, energy, tds, etcs, cpw, line_cats, max_speed) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?), (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind("s1", "Oslo-Lillestrøm", "NOR", "BN", 20, "Oslo S", "Lillestrøm", 2, '["1435mm"]', '["GC"]', '["AC 15kV-16.7Hz"]', '["track circuit"]', "[]", '["ATC-2"]', "[]", 160,
        "s2", "Bergen-Arna", "NOR", "BN", 8.5, "Bergen", "Arna", 1, '["1435mm"]', '["GC"]', '["AC 25kV-50Hz"]', '["track circuit"]', "[]", '["ATC-2"]', "[]", 130),
  ]);
});

describe("ERA tools", () => {
  it("are offered to the model", () => {
    const names = TOOL_SCHEMAS.map((t) => t.function.name);
    expect(names).toEqual(expect.arrayContaining(["eratv_search", "eratv_registration", "eratv_certificates", "eratv_route_check"]));
  });

  it("search by words, member state and parameter label", async () => {
    let r = await call("eratv_search", { q: "euro 4000", ms: "nor" });
    expect(r.json.total).toBe(1);
    expect(r.json.registrations[0]).toMatchObject({ id: REG.id, url: `https://eratv.era.europa.eu/Eratv/Home/View/${REG.ver}` });
    r = await call("eratv_search", { param: "gauging", value: "g1" });
    expect(r.json.params_matched).toEqual(["gaugingProfile"]);
    expect(r.json.total).toBe(1);
    r = await call("eratv_search", { param: "no such parameter" });
    expect(r.json.error).toMatch(/no ERATV parameter/);
    r = await call("eratv_search", {});
    expect(r.json.error).toMatch(/give q/);
    r = await call("eratv_search", { q: "100%_' OR 1=1 --" });
    expect(r.json.total).toBe(0);
  });

  it("registration with labelled parameters, restrictions and history", async () => {
    const r = await call("eratv_registration", { id: REG.id });
    expect(r.json.parameters["4.1.2.1 Maximum design speed [km/h]"]).toBe("120");
    expect(r.json.parameters["4.6.1 Energy supply system"]).toEqual({ "1435mm": "AC 15kV-16.7Hz" });
    expect(r.json.restrictions).toEqual([{ configuration: "1435mm", text: "Not on lines with ATC-2 version < 2." }]);
    expect(r.json.history[0]).toMatchObject({ hist: "H1", status: "Withdrawn" });
    expect(r.json.data_as_of).toBe("2026-12-05T02:30:00+00:00");
    const narrow = await call("eratv_registration", { id: REG.id, params: "speed" });
    expect(Object.keys(narrow.json.parameters)).toEqual(["4.1.2.1 Maximum design speed [km/h]"]);
  });

  it("a version id lists its registrations; unknown ids say so", async () => {
    let r = await call("eratv_registration", { id: REG.ver });
    expect(r.json.registrations.map((x: { id: string }) => x.id)).toEqual([REG.id]);
    r = await call("eratv_certificates", { id: "99-999" });
    expect(r.json.error).toMatch(/no ERATV registration/);
  });

  it("certificates come with their ERADIS matches", async () => {
    const r = await call("eratv_certificates", { id: REG.id });
    expect(r.json).toMatchObject({ matched: 1, total: 2 });
    expect(r.json.certificates[0].eradis[0]).toMatchObject({ kind: "EC declaration", url: "https://eradis.era.europa.eu/x" });
    expect(r.json.certificates[1].eradis).toEqual([]);
  });

  it("route check is indicative and finds the energy conflict", async () => {
    const r = await call("eratv_route_check", { id: REG.id });
    expect(r.json.disclaimer).toMatch(/Indicative/);
    expect(r.json.summary.match.km).toBe(20);
    expect(r.json.summary.conflict.km).toBe(8.5);
    expect(r.json.main_conflicts[0]).toMatchObject({ from: "Bergen", failing: ["energy"] });
    const other = await call("eratv_route_check", { id: REG.id, country: "SWE" });
    expect(other.json.error).toMatch(/no sections/);
    const bad = await call("eratv_route_check", { id: REG.id, country: "Norway" });
    expect(bad.json.error).toMatch(/alpha-3/);
  });
});

// Ported from the former data-api: tools/era_compat.js is the one copy shared by the map and this Worker.
const sec = (o: Partial<Section>): Section => ({
  id: "s", label: "s", country: "BEL", im: "", length_km: 1, op_start: "", op_end: "", gauges: ["1435"], gaugings: ["GC"],
  energy: ["AC 25kV-50Hz"], tds: ["track circuit"], etcs: [], cpw: [], max_speed: 160, ...o,
});

describe("era_compat", () => {
  it("lets smaller gauging profiles run on larger lines, not the reverse", () => {
    expect(ERC.checkGauging({ gaugingProfile: ["G1"] }, sec({ gaugings: ["GC"] }))).toBe("ok");
    expect(ERC.checkGauging({ gaugingProfile: ["GC"] }, sec({ gaugings: ["G1"] }))).toBe("fail");
    expect(ERC.checkGauging({ gaugingProfile: ["Other (specify)"] }, sec({}))).toBe("unknown");
    expect(ERC.checkGauging({ gaugingProfile: ["G1"] }, sec({ gaugings: ["BE2"] }))).toBe("unknown");
  });
  it("handles autonomous, hauled and non-electrified cases", () => {
    expect(ERC.checkEnergy({ energySupplySystem: ["AC 25kV-50Hz"] }, sec({ energy: ["Not electrified"] }))).toBe("fail");
    expect(ERC.checkEnergy({ energySupplySystem: ["Autonomous"] }, sec({ energy: ["Not electrified"] }))).toBe("ok");
    expect(ERC.checkEnergy({ energySupplySystem: ["None (for hauled passenger vehicles and special vehicles)"] }, sec({}))).toBe("na");
  });
  it("matches ETCS levels and legacy systems by token", () => {
    expect(ERC.checkProtection({ etcsEquipmentOnBoardLevel: ["Level 2"] }, sec({ etcs: ["1"] }))).toBe("ok");
    expect(ERC.checkProtection({ protectionLegacySystem: ["Indusi/PZB"] }, sec({ cpw: ["PZB 90"] }))).toBe("ok");
    expect(ERC.checkProtection({ protectionLegacySystem: ["KVB"] }, sec({ cpw: ["PZB 90"] }))).toBe("fail");
    expect(ERC.checkProtection({ protectionLegacySystem: ["TBL"] }, sec({ cpw: ["TBL1+"] }))).toBe("ok");
  });
  it("treats RINF wheel detectors as axle counters", () => {
    expect(ERC.checkDetection({ trainDetectionSystemType: ["axle counters"] }, sec({ tds: ["wheel detector"] }))).toBe("ok");
    expect(ERC.checkDetection({ trainDetectionSystemType: ["axle counters"] }, sec({ tds: ["track circuit"] }))).toBe("fail");
  });
  it("is fail if any criterion fails, ok only if all pass", () => {
    const v = { wheelSetGaugeTransformationMethod: ["1435mm"], gaugingProfile: ["G1"], energySupplySystem: ["AC 25kV-50Hz"],
      trainDetectionSystemType: ["track circuit"], protectionLegacySystem: ["TBL1+"] };
    expect(ERC.evaluate(v, sec({ cpw: ["TBL1+"] })).overall).toBe("ok");
    expect(ERC.evaluate(v, sec({ cpw: ["TBL1+"], gauges: ["1668"] })).overall).toBe("fail");
    expect(ERC.evaluate(v, sec({ cpw: [] })).overall).toBe("unknown");
  });
  it("reads the map's per-country RINF rows", () => {
    const [s] = ERC.sectionsFromRows("NOR", [["id1", "A-B", "BN", 2, "A", "B", ["1435"], ["GC"], [], [], [], [], 80]]);
    expect(s).toMatchObject({ id: "id1", country: "NOR", length_km: 2, op_end: "B", max_speed: 80 });
  });
});
