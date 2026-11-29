/**
 * First-cut vehicle / route compatibility between an ERATV registration and RINF sections of line.
 *
 * INDICATIVE ONLY. It compares the published labels of five parameters (track gauge, gauging, energy supply,
 * train detection, train protection). It is not a route compatibility check under Article 23 of Directive
 * (EU) 2016/797 / OPE TSI 4.2.2.5, which needs the full parameter sets and the IM's conditions.
 */

export type Status = "ok" | "fail" | "unknown" | "na";
export const CRITERIA = ["gauge", "gauging", "energy", "detection", "protection"] as const;
export type Criterion = (typeof CRITERIA)[number];

export interface VehicleCodes {
  wheelSetGaugeTransformationMethod?: string[];
  gaugingProfile?: string[];
  energySupplySystem?: string[];
  trainDetectionSystemType?: string[];
  etcsEquipmentOnBoardLevel?: string[];
  protectionLegacySystem?: string[];
  vehicleSubCategory?: string[];
  maximumDesignSpeed?: string[];
}

export interface Section {
  id: string;
  label: string;
  country: string;
  im: string;
  length_km: number;
  op_start: string;
  op_end: string;
  gauges: string[];
  gaugings: string[];
  energy: string[];
  tds: string[];
  etcs: string[];
  cpw: string[];
  max_speed: number | null;
}

const n = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const GENERIC = new Set(["OTHERS", "OTHER", "SPECIFY", "NONE", "SYSTEM", "SYSTEMS", "CLASS", "AND", "THE", "WITH", "NOT", "APPLICABLE", "VERSION", "LEVEL"]);
// System families: RINF writes "TBL1+" and "PZB 90" where ERATV writes "TBL" and "Indusi/PZB".
const tokens = (s: string) =>
  s.toUpperCase().split(/[^A-Z0-9+]+/)
    .map((t) => t.replace(/^([A-Z]{2,})[0-9+]+$/, "$1"))
    .filter((t) => t.length >= 2 && !GENERIC.has(t) && !/^\d+$/.test(t));

// Which line gauging profiles a vehicle profile fits within (EN 15273). Conservative; same-name always fits.
const GAUGE_FITS: Record<string, string[]> = {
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

export function isHauled(v: VehicleCodes): boolean {
  return (v.vehicleSubCategory ?? []).some((s) => /wagon|hauled|coach|special/i.test(s)) &&
    !(v.vehicleSubCategory ?? []).some((s) => /locomotive|trainset|multiple|railcar/i.test(s));
}

export function checkGauge(v: VehicleCodes, s: Section): Status {
  const vg = (v.wheelSetGaugeTransformationMethod ?? []).map((x) => x.match(/\d{3,4}/)?.[0]).filter(Boolean) as string[];
  const tg = s.gauges.map((x) => x.match(/\d{3,4}/)?.[0]).filter(Boolean) as string[];
  if (!vg.length || !tg.length) return "unknown";
  return tg.some((t) => vg.includes(t)) ? "ok" : "fail";
}

const KNOWN_GAUGES = new Set(Object.entries(GAUGE_FITS).flatMap(([k, v]) => [k, ...v]));

export function checkGauging(v: VehicleCodes, s: Section): Status {
  const known = (x: string) => n(x) && !/other|notapplicable|specify/.test(n(x));
  const vp = (v.gaugingProfile ?? []).filter(known).map(n);
  const tp = s.gaugings.filter(known).map(n);
  if (!vp.length || !tp.length) return "unknown";
  if (vp.some((a) => tp.some((b) => a === b || (GAUGE_FITS[a] ?? []).includes(b)))) return "ok";
  // Only a conflict when both sides use profiles whose hierarchy we know; national profiles (DE3, BE2, FR-3.3 …)
  // need the EN 15273 annexes, so those stay "unknown".
  return vp.every((a) => KNOWN_GAUGES.has(a)) && tp.every((b) => KNOWN_GAUGES.has(b)) ? "fail" : "unknown";
}

export function checkEnergy(v: VehicleCodes, s: Section): Status {
  const ve = (v.energySupplySystem ?? []).map(n);
  if (!s.energy.length || !ve.length) return "unknown";
  const autonomous = ve.some((x) => x.includes("autonomous"));
  if (ve.some((x) => x.startsWith("none")) || isHauled(v)) return "na";
  const te = s.energy.map(n);
  if (te.every((t) => t === "notelectrified")) return autonomous ? "ok" : "fail";
  if (autonomous) return "ok";
  return te.some((t) => ve.includes(t)) ? "ok" : "fail";
}

// RINF and ERATV name some detection systems differently.
const TDS_SYNONYMS: Record<string, string> = { wheeldetector: "axlecounters", wheeldetectors: "axlecounters", axlecounter: "axlecounters" };
const tds = (x: string) => TDS_SYNONYMS[n(x)] ?? n(x);

export function checkDetection(v: VehicleCodes, s: Section): Status {
  const vd = (v.trainDetectionSystemType ?? []).map(tds).filter((x) => x && x !== "none");
  const td = s.tds.map(tds).filter(Boolean);
  if (!vd.length || !td.length) return "unknown";
  return td.every((t) => vd.includes(t)) ? "ok" : "fail";
}

function etcsLevel(label: string): number | null {
  const m = label.match(/level\s*_?(\d)/i) ?? label.match(/^\s*(\d)\s*$/);
  if (m) return Number(m[1]);
  if (/set[\s_#]*\d|baseline|2016\/919|2019\/776|2020\/387|2023\/1695|2012\/696|2006\/679/i.test(label)) return 1;
  return null;
}

export function checkProtection(v: VehicleCodes, s: Section): Status {
  if (isHauled(v)) return "na";
  const vLevels = (v.etcsEquipmentOnBoardLevel ?? []).map(etcsLevel).filter((x): x is number => x !== null);
  const tLevels = s.etcs.map(etcsLevel).filter((x): x is number => x !== null && x > 0);
  const vMax = vLevels.length ? Math.max(...vLevels) : 0;
  if (tLevels.length && vMax > 0 && tLevels.some((l) => vMax >= l)) return "ok";
  const vt = new Set((v.protectionLegacySystem ?? []).flatMap(tokens));
  const tt = s.cpw.flatMap(tokens);
  if (tt.some((t) => vt.has(t))) return "ok";
  if (!tLevels.length && !tt.length) return "unknown";
  if (!vt.size && vMax === 0) return "unknown";
  return "fail";
}

const CHECKS: Record<Criterion, (v: VehicleCodes, s: Section) => Status> = {
  gauge: checkGauge,
  gauging: checkGauging,
  energy: checkEnergy,
  detection: checkDetection,
  protection: checkProtection,
};

export function evaluate(v: VehicleCodes, s: Section): { overall: Status; by: Record<Criterion, Status> } {
  const by = Object.fromEntries(CRITERIA.map((c) => [c, CHECKS[c](v, s)])) as Record<Criterion, Status>;
  const vals = Object.values(by);
  const overall: Status = vals.includes("fail") ? "fail" : vals.every((x) => x === "ok" || x === "na") ? "ok" : "unknown";
  return { overall, by };
}

export interface Summary {
  sections: number;
  km: number;
  ok: { sections: number; km: number };
  fail: { sections: number; km: number };
  unknown: { sections: number; km: number };
  criteria: Record<Criterion, Record<Status, number>>;
}

export function summarise(results: { overall: Status; by: Record<Criterion, Status>; km: number }[]): Summary {
  const z = () => ({ sections: 0, km: 0 });
  const out: Summary = {
    sections: 0, km: 0, ok: z(), fail: z(), unknown: z(),
    criteria: Object.fromEntries(CRITERIA.map((c) => [c, { ok: 0, fail: 0, unknown: 0, na: 0 }])) as Summary["criteria"],
  };
  for (const r of results) {
    out.sections++;
    out.km += r.km;
    const bucket = r.overall === "na" ? out.ok : out[r.overall];
    bucket.sections++;
    bucket.km += r.km;
    for (const c of CRITERIA) out.criteria[c][r.by[c]]++;
  }
  const round = (x: { km: number }) => (x.km = Math.round(x.km * 10) / 10);
  round(out);
  [out.ok, out.fail, out.unknown].forEach(round);
  return out;
}
