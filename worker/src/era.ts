/**
 * ERA register tools: ERATV vehicle-type registrations, their certificates matched to ERADIS, and the indicative
 * RINF route check. Tables: worker/era_schema.sql (generated from tools/era_kg/tables.py), loaded into this
 * database by the nightly mirror (tools/era_mirror.py). Register data is not library text: no chunk ids, so the
 * answer names the registration and links the official ERATV entry instead of citing [c:…].
 */
import * as ERC from "../../tools/era_compat.js";
import type { Section, VehicleCodes } from "../../tools/era_compat.js";
import type { ToolContext, ToolOutput } from "./tools";

const MAX_RESULT = 14_000;
const str = (v: unknown, max = 200): string | undefined => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);
const like = (s: string) => `%${s.replace(/[%_\\]/g, "")}%`;
const eratvUrl = (ver: string) => `https://eratv.era.europa.eu/Eratv/Home/View/${encodeURIComponent(ver)}`;
const COUNTRY = /^[A-Z]{3}$/;

export const ERA_TOOL_SCHEMAS = [
  {
    type: "function",
    function: {
      name: "eratv_search",
      description:
        "Search ERATV (European Register of Authorised Types of Vehicles): registrations of vehicle-type versions per member state. Match on type/version id, name, platform, EIN or manufacturer, and/or filter by member state (ISO3, e.g. NOR), status, or a technical parameter (by key or label, e.g. param=\"gauging\" value=\"G1\").",
      parameters: {
        type: "object",
        properties: {
          q: { type: "string", description: "Words in id, name, platform, EIN or manufacturer" },
          ms: { type: "string", description: "Authorising member state, ISO 3166 alpha-3 (NOR, SWE, DEU …) or EU" },
          status: { type: "string", description: "Authorisation status, e.g. Valid, Active, Withdrawn" },
          param: { type: "string", description: "Parameter key or words of its label, e.g. maximumDesignSpeed or \"design speed\"" },
          value: { type: "string", description: "Words in the parameter's value (needs param)" },
          limit: { type: "integer", minimum: 1, maximum: 25 },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "eratv_registration",
      description:
        "One ERATV registration in full: identification, authorisation (status, EIN, dates, holder), parameters with ERATV index and unit (per configuration where they differ), non-coded restrictions and authorisation history. Give its id (e.g. 11-001-0001-3-003-BEL) or a version id to list its registrations.",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string" },
          params: { type: "string", description: "Only parameters whose label/key/index contains these words (optional)" },
        },
        required: ["id"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "eratv_certificates",
      description: "Certificates and declarations referenced by an ERATV registration, with the ERADIS documents they match (kind, identifier, issue/validity, bodies, link).",
      parameters: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
    },
  },
  {
    type: "function",
    function: {
      name: "eratv_route_check",
      description:
        "INDICATIVE comparison of an ERATV registration with RINF sections of line in one country (track gauge, gauging, energy supply, train detection, train protection): km that match, conflict or lack data, and the main conflicts. Not a route compatibility check under Directive (EU) 2016/797 Art. 23.",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string" },
          country: { type: "string", description: "ISO 3166 alpha-3, default the registration's member state" },
        },
        required: ["id"],
      },
    },
  },
] as const;

const missing = (e: unknown) => /no such table/i.test(String((e as Error)?.message ?? e));
const NOT_LOADED = { error: "the ERA register data (ERATV/RINF) is not loaded in this database yet" };

async function withTables(name: string, fn: () => Promise<ToolOutput>): Promise<ToolOutput> {
  try {
    return await fn();
  } catch (e) {
    if (missing(e)) return { result: JSON.stringify(NOT_LOADED), summary: `${name}: ERA data not loaded` };
    throw e;
  }
}

async function eraMeta(ctx: ToolContext): Promise<Record<string, string>> {
  const { results } = await ctx.env.DB.prepare("SELECT k, v FROM era_meta").all<{ k: string; v: string }>();
  return Object.fromEntries((results ?? []).map((r) => [r.k, r.v]));
}

interface RegRow { id: string; ver: string; type: string; ms: string | null; ms_name: string | null; name: string | null; status: string | null; ein: string | null; issued: string | null; json: string }
type Restr = [string, number];
interface Hist { hist?: string; restr?: Restr[]; note?: number; [k: string]: unknown }
interface Reg {
  restr?: Restr[]; note?: number;
  id: string; ver: string; type: string; ms?: string; msName?: string; name?: string; src?: string;
  p: Record<string, string[]>; cp: Record<string, [string, string[]][]>; codes?: VehicleCodes; certs: string[]; hist: Hist[];
}

async function findReg(ctx: ToolContext, raw: string): Promise<{ reg?: Reg; candidates?: RegRow[] }> {
  const id = raw.trim();
  const row = await ctx.env.DB.prepare("SELECT * FROM eratv_regs WHERE id = ? OR id = ?").bind(id, encodeURIComponent(id)).first<RegRow>();
  if (row) return { reg: JSON.parse(row.json) as Reg };
  const { results } = await ctx.env.DB.prepare(
    "SELECT id, ver, type, ms, ms_name, name, status, ein, issued, '' AS json FROM eratv_regs WHERE ver = ?1 OR type = ?1 OR id LIKE ?2 ORDER BY id LIMIT 30",
  ).bind(id, `${id.replace(/[%_]/g, "")}%`).all<RegRow>();
  return { candidates: results ?? [] };
}

async function texts(ctx: ToolContext, reg: Reg): Promise<Map<number, string>> {
  const ids = new Set<number>();
  for (const x of [reg, ...(reg.hist ?? [])]) {
    for (const [, t] of x.restr ?? []) if (t >= 0) ids.add(t);
    if (typeof x.note === "number" && x.note >= 0) ids.add(x.note);
  }
  const out = new Map<number, string>();
  if (!ids.size) return out;
  const list = [...ids].slice(0, 90);
  const { results } = await ctx.env.DB.prepare(`SELECT id, part, text FROM eratv_texts WHERE id IN (${list.map(() => "?").join(",")}) ORDER BY id, part`)
    .bind(...list).all<{ id: number; part: number; text: string }>();
  for (const r of results ?? []) out.set(r.id, (out.get(r.id) ?? "") + r.text);
  return out;
}

function summaryRow(r: Pick<RegRow, "id" | "ver" | "type" | "ms" | "name" | "status" | "ein" | "issued">) {
  return { id: r.id, version: r.ver, type: r.type, ms: r.ms || undefined, name: r.name || undefined, status: r.status || undefined, ein: r.ein || undefined, issued: r.issued || undefined, url: eratvUrl(r.ver) };
}

const notFound = (id: string, candidates: RegRow[] | undefined, what: string): ToolOutput =>
  candidates?.length
    ? { result: JSON.stringify({ note: `“${id}” is not a registration id; registrations of that version/type:`, registrations: candidates.map(summaryRow) }), summary: `${what}: ${candidates.length} registrations for ${clip(id, 30)}` }
    : { result: JSON.stringify({ error: `no ERATV registration “${id}”; use eratv_search` }), summary: `${what}: ${clip(id, 30)} not found` };

async function toolSearch(ctx: ToolContext, a: any): Promise<ToolOutput> {
  const where: string[] = [];
  const args: unknown[] = [];
  const q = str(a.q, 120);
  if (q) {
    for (const w of q.split(/\s+/).slice(0, 6)) {
      args.push(like(w));
      const i = args.length;
      where.push(`(id LIKE ?${i} OR name LIKE ?${i} OR platform LIKE ?${i} OR ein LIKE ?${i} OR mfr LIKE ?${i})`);
    }
  }
  const ms = str(a.ms, 10)?.toUpperCase();
  if (ms) { args.push(ms); where.push(`ms = ?${args.length}`); }
  const status = str(a.status, 40);
  if (status) { args.push(like(status)); where.push(`status LIKE ?${args.length}`); }
  const param = str(a.param, 80);
  let paramKeys: string[] = [];
  if (param) {
    const { results } = await ctx.env.DB.prepare("SELECT k FROM eratv_params WHERE k = ?1 OR label LIKE ?2 OR idx = ?1 ORDER BY ord LIMIT 8")
      .bind(param, like(param)).all<{ k: string }>();
    paramKeys = (results ?? []).map((r) => r.k);
    if (!paramKeys.length) return { result: JSON.stringify({ error: `no ERATV parameter matches “${param}”` }), summary: `ERATV: no parameter “${clip(param, 30)}”` };
    const value = str(a.value, 80);
    const keys = paramKeys.map((k) => { args.push(k); return `?${args.length}`; }).join(",");
    let cond = `k IN (${keys})`;
    if (value) { args.push(like(value)); cond += ` AND v LIKE ?${args.length}`; }
    where.push(`id IN (SELECT reg FROM eratv_values WHERE ${cond})`);
  }
  if (!where.length) return { result: JSON.stringify({ error: "give q, ms, status or param" }), summary: "ERATV search: no criteria" };
  const limit = Math.min(Math.max(Number(a.limit) || 15, 1), 25);
  const w = `WHERE ${where.join(" AND ")}`;
  const [rows, total] = await ctx.env.DB.batch([
    ctx.env.DB.prepare(`SELECT id, ver, type, ms, name, status, ein, issued FROM eratv_regs ${w} ORDER BY modified DESC, id LIMIT ${limit}`).bind(...args),
    ctx.env.DB.prepare(`SELECT COUNT(*) AS n FROM eratv_regs ${w}`).bind(...args),
  ]);
  const n = (total.results[0] as { n: number } | undefined)?.n ?? 0;
  const meta = await eraMeta(ctx);
  const regs = (rows.results as RegRow[]).map(summaryRow);
  const desc = [q, ms, status, param && `${param}${a.value ? `=${a.value}` : ""}`].filter(Boolean).join(", ");
  return {
    result: JSON.stringify({ total: n, shown: regs.length, data_as_of: meta["eratv.updatedAt"], params_matched: paramKeys.length ? paramKeys : undefined, registrations: regs }),
    summary: `Searching ERATV (${clip(desc, 60)}) — ${n} registrations`,
  };
}

async function toolRegistration(ctx: ToolContext, a: any): Promise<ToolOutput> {
  const id = str(a.id, 80);
  if (!id) return { result: JSON.stringify({ error: "id is required" }), summary: "ERATV: missing id" };
  const { reg, candidates } = await findReg(ctx, id);
  if (!reg) return notFound(id, candidates, "ERATV registration");
  const [tx, pRows, meta] = await Promise.all([
    texts(ctx, reg),
    ctx.env.DB.prepare("SELECT k, label, idx, unit FROM eratv_params").all<{ k: string; label: string; idx: string; unit: string }>(),
    eraMeta(ctx),
  ]);
  const P = new Map((pRows.results ?? []).map((p) => [p.k, p]));
  const filter = str(a.params, 80)?.toLowerCase().split(/\s+/);
  const keep = (k: string) => {
    if (!filter) return true;
    const p = P.get(k);
    const hay = `${k} ${p?.label ?? ""} ${p?.idx ?? ""}`.toLowerCase();
    return filter.every((w) => hay.includes(w));
  };
  const label = (k: string) => { const p = P.get(k); return p ? `${p.idx ? `${p.idx} ` : ""}${p.label}${p.unit ? ` [${p.unit}]` : ""}` : k; };
  const params: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(reg.p ?? {})) if (keep(k)) params[label(k)] = v.length === 1 ? v[0] : v;
  for (const [k, entries] of Object.entries(reg.cp ?? {})) if (keep(k)) params[label(k)] = Object.fromEntries(entries.map(([cfg, v]) => [cfg || "all", v.length === 1 ? v[0] : v]));
  const t = (i: unknown) => (typeof i === "number" && i >= 0 ? tx.get(i) ?? "" : "");
  const restr = (x: { restr?: Restr[] }) => (x.restr ?? []).map(([cfg, i]) => ({ configuration: cfg || "all", text: clip(t(i), 1500) }));
  const { p: _p, cp: _cp, hist, restr: _r, note, codes: _c, cm: _cm, certs, ...head } = reg as Reg & { cm?: unknown };
  const out = {
    ...head,
    url: eratvUrl(reg.ver),
    website_only: reg.src === "site" ? "listed on the ERATV website only; no parameters in ERA's knowledge graph" : undefined,
    note: t(note) || undefined,
    restrictions: restr(reg),
    certificates: certs.length ? `${certs.length} referenced (use eratv_certificates)` : "none referenced",
    history: (hist ?? []).slice(1, 6).map((h) => ({ ...h, restr: undefined, note: undefined, restrictions: h.restr ? restr(h) : undefined })),
    parameters: params,
    data_as_of: meta["eratv.updatedAt"],
  };
  let result = JSON.stringify(out);
  if (result.length > MAX_RESULT) result = `${result.slice(0, MAX_RESULT)}… [truncated; ask again with params="…" to narrow the parameters]`;
  return { result, summary: `ERATV ${reg.id}${reg.name ? ` (${clip(reg.name, 40)})` : ""} — ${Object.keys(params).length} parameters` };
}

async function toolCertificates(ctx: ToolContext, a: any): Promise<ToolOutput> {
  const id = str(a.id, 80);
  if (!id) return { result: JSON.stringify({ error: "id is required" }), summary: "ERATV certificates: missing id" };
  const { reg, candidates } = await findReg(ctx, id);
  if (!reg) return notFound(id, candidates, "ERATV certificates");
  const { results } = await ctx.env.DB.prepare("SELECT cert, kind, ident, title, issued, valid, state, url, bodies FROM eratv_certs WHERE reg = ? ORDER BY cert")
    .bind(reg.id).all<Record<string, string | number | null>>();
  const meta = await eraMeta(ctx);
  const rows = results ?? [];
  const certs = (reg.certs ?? []).map((raw, i) => ({
    reference: raw,
    eradis: rows.filter((r) => r.cert === i).map(({ cert: _c, ...m }) => Object.fromEntries(Object.entries(m).filter(([, v]) => v))),
  }));
  const matched = certs.filter((c) => c.eradis.length).length;
  return {
    result: JSON.stringify({ id: reg.id, url: eratvUrl(reg.ver), matched, total: certs.length, eradis_as_of: meta["eratv.eradisUpdatedAt"] || undefined, certificates: certs }),
    summary: `ERATV ${reg.id} certificates — ${matched} of ${certs.length} found in ERADIS`,
  };
}

const parseList = (x: unknown): string[] => (typeof x === "string" && x.startsWith("[") ? (JSON.parse(x) as string[]) : []);

async function toolRouteCheck(ctx: ToolContext, a: any): Promise<ToolOutput> {
  const id = str(a.id, 80);
  if (!id) return { result: JSON.stringify({ error: "id is required" }), summary: "Route check: missing id" };
  const { reg, candidates } = await findReg(ctx, id);
  if (!reg) return notFound(id, candidates, "Route check");
  const country = (str(a.country, 20) ?? reg.ms ?? "").toUpperCase();
  if (!COUNTRY.test(country)) return { result: JSON.stringify({ error: "country must be an ISO 3166 alpha-3 code, e.g. NOR" }), summary: "Route check: invalid country" };
  const { results } = await ctx.env.DB.prepare(
    "SELECT id, label, country, im, length_km, op_start, op_end, gauges, gaugings, energy, tds, etcs, cpw, max_speed FROM rinf_sol WHERE country = ?",
  ).bind(country).all<Record<string, unknown>>();
  const sections: Section[] = (results ?? []).map((s) => ({
    id: String(s.id), label: String(s.label ?? ""), country, im: String(s.im ?? ""), length_km: Number(s.length_km ?? 0),
    op_start: String(s.op_start ?? ""), op_end: String(s.op_end ?? ""), gauges: parseList(s.gauges), gaugings: parseList(s.gaugings),
    energy: parseList(s.energy), tds: parseList(s.tds), etcs: parseList(s.etcs), cpw: parseList(s.cpw), max_speed: (s.max_speed as number) ?? null,
  }));
  const meta = await eraMeta(ctx);
  if (!sections.length) {
    return { result: JSON.stringify({ id: reg.id, country, error: `RINF has no sections of line for ${country}`, disclaimer: ERC.DISCLAIMER }), summary: `Route check ${reg.id} in ${country} — no RINF data` };
  }
  const codes = reg.codes ?? {};
  const { summary, results: res } = ERC.routeCheck(codes, sections);
  const conflicts = res.filter((r) => r.overall === "fail").slice(0, 12).map((r) => ({
    from: r.sec.op_start, to: r.sec.op_end, km: r.km, failing: ERC.CRITERIA.filter((c) => r.by[c] === "fail"),
    line: { gauges: r.sec.gauges, gaugings: r.sec.gaugings, energy: r.sec.energy, detection: r.sec.tds, etcs: r.sec.etcs, legacy: r.sec.cpw },
  }));
  return {
    result: JSON.stringify({
      id: reg.id, name: reg.name, country, disclaimer: ERC.DISCLAIMER, vehicle: codes,
      summary: { sections: summary.sections, km: summary.km, match: summary.ok, conflict: summary.fail, not_enough_data: summary.unknown, by_criterion: summary.criteria },
      main_conflicts: conflicts, rinf_as_of: meta["rinf.updatedAt"], eratv_url: eratvUrl(reg.ver),
    }),
    summary: `Route check ${reg.id} in ${country} — ${summary.ok.km} km match, ${summary.fail.km} km conflict, ${summary.unknown.km} km unknown`,
  };
}

export const ERA_IMPL: [string, (ctx: ToolContext, a: any) => Promise<ToolOutput>][] = [
  ["eratv_search", (c, a) => withTables("ERATV search", () => toolSearch(c, a))],
  ["eratv_registration", (c, a) => withTables("ERATV registration", () => toolRegistration(c, a))],
  ["eratv_certificates", (c, a) => withTables("ERATV certificates", () => toolCertificates(c, a))],
  ["eratv_route_check", (c, a) => withTables("Route check", () => toolRouteCheck(c, a))],
];
