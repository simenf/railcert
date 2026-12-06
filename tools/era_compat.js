/**
 * First-cut vehicle / route compatibility between an ERATV registration and RINF sections of line.
 * One copy for both users: tools/navigator.py inlines it into the map (ERATV tab, "Where it can run"),
 * and the ask Worker imports it (worker/src/era.ts, tool eratv_route_check). Plain JavaScript, no imports.
 *
 * INDICATIVE ONLY. It compares the published labels of five parameters (track gauge, gauging, energy supply,
 * train detection, train protection). It is not a route compatibility check under Article 23 of Directive
 * (EU) 2016/797 / OPE TSI 4.2.2.5, which needs the full parameter sets and the IM's conditions.
 *
 * Vehicle codes: {wheelSetGaugeTransformationMethod, gaugingProfile, energySupplySystem, trainDetectionSystemType,
 *   etcsEquipmentOnBoardLevel, protectionLegacySystem, vehicleSubCategory, maximumDesignSpeed} -> string[]
 * Section: {id, label, country, im, length_km, op_start, op_end, gauges, gaugings, energy, tds, etcs, cpw, max_speed}
 * Status: "ok" | "fail" | "unknown" | "na"
 */

export const CRITERIA = ["gauge", "gauging", "energy", "detection", "protection"];

export const DISCLAIMER =
  "Indicative comparison of published ERATV and RINF values (track gauge, gauging, energy supply, train detection, " +
  "train protection). Not a route compatibility check under Directive (EU) 2016/797 Art. 23 / OPE TSI 4.2.2.5.";

const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, "");
const GENERIC = new Set(["OTHERS", "OTHER", "SPECIFY", "NONE", "SYSTEM", "SYSTEMS", "CLASS", "AND", "THE", "WITH", "NOT", "APPLICABLE", "VERSION", "LEVEL"]);
// System families: RINF writes "TBL1+" and "PZB 90" where ERATV writes "TBL" and "Indusi/PZB".
const tokens = (s) =>
  String(s).toUpperCase().split(/[^A-Z0-9+]+/)
    .map((t) => t.replace(/^([A-Z]{2,})[0-9+]+$/, "$1"))
    .filter((t) => t.length >= 2 && !GENERIC.has(t) && !/^\d+$/.test(t));

// Which line gauging profiles a vehicle profile fits within (EN 15273). Conservative; same-name always fits.
const GAUGE_FITS = {
  g1: ["ga", "gb", "gc", "g2", "gb1", "gb2"],
  uic5051: ["g1", "ga", "gb", "gc", "g2", "gb1", "gb2"],
  ga: ["gb", "gc", "gb1", "gb2"],
  gb: ["gc", "gb1", "gb2"],
  gb1: ["gb2", "gc"],
  g2: ["gc"],
  gi1: ["gi2", "gi3"],
  gi2: ["gi3"],
  gc: [],
  gi3: [],
};
const KNOWN_GAUGES = new Set(Object.entries(GAUGE_FITS).flatMap(([k, v]) => [k, ...v]));

export function isHauled(v) {
  const sub = v.vehicleSubCategory || [];
  return sub.some((s) => /wagon|hauled|coach|special/i.test(s)) && !sub.some((s) => /locomotive|trainset|multiple|railcar/i.test(s));
}

export function checkGauge(v, s) {
  const mm = (x) => (String(x).match(/\d{3,4}/) || [])[0];
  const vg = (v.wheelSetGaugeTransformationMethod || []).map(mm).filter(Boolean);
  const tg = s.gauges.map(mm).filter(Boolean);
  if (!vg.length || !tg.length) return "unknown";
  return tg.some((t) => vg.includes(t)) ? "ok" : "fail";
}

export function checkGauging(v, s) {
  const known = (x) => norm(x) && !/other|notapplicable|specify/.test(norm(x));
  const vp = (v.gaugingProfile || []).filter(known).map(norm);
  const tp = s.gaugings.filter(known).map(norm);
  if (!vp.length || !tp.length) return "unknown";
  if (vp.some((a) => tp.some((b) => a === b || (GAUGE_FITS[a] || []).includes(b)))) return "ok";
  // Only a conflict when both sides use profiles whose hierarchy we know; national profiles (DE3, BE2, FR-3.3 …)
  // need the EN 15273 annexes, so those stay "unknown".
  return vp.every((a) => KNOWN_GAUGES.has(a)) && tp.every((b) => KNOWN_GAUGES.has(b)) ? "fail" : "unknown";
}

export function checkEnergy(v, s) {
  const ve = (v.energySupplySystem || []).map(norm);
  if (!s.energy.length || !ve.length) return "unknown";
  const autonomous = ve.some((x) => x.includes("autonomous"));
  if (ve.some((x) => x.startsWith("none")) || isHauled(v)) return "na";
  const te = s.energy.map(norm);
  if (te.every((t) => t === "notelectrified")) return autonomous ? "ok" : "fail";
  if (autonomous) return "ok";
  return te.some((t) => ve.includes(t)) ? "ok" : "fail";
}

// RINF and ERATV name some detection systems differently.
const TDS_SYNONYMS = { wheeldetector: "axlecounters", wheeldetectors: "axlecounters", axlecounter: "axlecounters" };
const tds = (x) => TDS_SYNONYMS[norm(x)] || norm(x);

export function checkDetection(v, s) {
  const vd = (v.trainDetectionSystemType || []).map(tds).filter((x) => x && x !== "none");
  const td = s.tds.map(tds).filter(Boolean);
  if (!vd.length || !td.length) return "unknown";
  return td.every((t) => vd.includes(t)) ? "ok" : "fail";
}

function etcsLevel(label) {
  const m = String(label).match(/level\s*_?(\d)/i) || String(label).match(/^\s*(\d)\s*$/);
  if (m) return Number(m[1]);
  if (/set[\s_#]*\d|baseline|2016\/919|2019\/776|2020\/387|2023\/1695|2012\/696|2006\/679/i.test(label)) return 1;
  return null;
}

export function checkProtection(v, s) {
  if (isHauled(v)) return "na";
  const vLevels = (v.etcsEquipmentOnBoardLevel || []).map(etcsLevel).filter((x) => x !== null);
  const tLevels = s.etcs.map(etcsLevel).filter((x) => x !== null && x > 0);
  const vMax = vLevels.length ? Math.max(...vLevels) : 0;
  if (tLevels.length && vMax > 0 && tLevels.some((l) => vMax >= l)) return "ok";
  const vt = new Set((v.protectionLegacySystem || []).flatMap(tokens));
  const tt = s.cpw.flatMap(tokens);
  if (tt.some((t) => vt.has(t))) return "ok";
  if (!tLevels.length && !tt.length) return "unknown";
  if (!vt.size && vMax === 0) return "unknown";
  return "fail";
}

const CHECKS = { gauge: checkGauge, gauging: checkGauging, energy: checkEnergy, detection: checkDetection, protection: checkProtection };

export function evaluate(v, s) {
  const by = {};
  for (const c of CRITERIA) by[c] = CHECKS[c](v, s);
  const vals = Object.values(by);
  const overall = vals.includes("fail") ? "fail" : vals.every((x) => x === "ok" || x === "na") ? "ok" : "unknown";
  return { overall, by };
}

/** results: [{overall, by, km}] -> {sections, km, ok, fail, unknown: {sections, km}, criteria: {c: {ok, fail, unknown, na}}} */
export function summarise(results) {
  const z = () => ({ sections: 0, km: 0 });
  const criteria = {};
  for (const c of CRITERIA) criteria[c] = { ok: 0, fail: 0, unknown: 0, na: 0 };
  const out = { sections: 0, km: 0, ok: z(), fail: z(), unknown: z(), criteria };
  for (const r of results) {
    out.sections++;
    out.km += r.km;
    const bucket = r.overall === "na" ? out.ok : out[r.overall];
    bucket.sections++;
    bucket.km += r.km;
    for (const c of CRITERIA) out.criteria[c][r.by[c]]++;
  }
  for (const x of [out, out.ok, out.fail, out.unknown]) x.km = Math.round(x.km * 10) / 10;
  return out;
}

/** RINF per-country file rows (see tools/era_kg/publicdata.py) -> Section objects. */
export const SECTION_COLS = ["id", "label", "im", "length_km", "op_start", "op_end", "gauges", "gaugings", "energy", "tds", "etcs", "cpw", "max_speed"];
export function sectionsFromRows(country, rows) {
  return rows.map((row) => {
    const s = { country };
    SECTION_COLS.forEach((c, i) => (s[c] = row[i]));
    return s;
  });
}

/** Evaluate one vehicle against every section; conflicts first, then longest first. */
export function routeCheck(codes, sections) {
  const results = sections.map((sec) => ({ ...evaluate(codes, sec), km: Number(sec.length_km) || 0, sec }));
  const order = { fail: 0, unknown: 1, ok: 2, na: 3 };
  results.sort((a, b) => order[a.overall] - order[b.overall] || b.km - a.km);
  return { summary: summarise(results), results };
}
