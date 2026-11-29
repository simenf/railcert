import { CRITERIA, evaluate, summarise, type Section, type VehicleCodes } from "./compat";
import { HttpError, intParam, json } from "./http";

export interface Env {
  DB: D1Database;
  MIRROR: R2Bucket;
  LIMITER?: { limit(o: { key: string }): Promise<{ success: boolean }> };
  ALLOWED_ORIGINS?: string;
}

const SUMMARY_COLS = "id, ver, type, ms, ms_name, name, platform, cat, sub, mfr, status, ein, issued, modified";

export async function health(env: Env): Promise<Response> {
  const row = await env.DB.prepare("SELECT value FROM meta WHERE key = 'manifest'").first<{ value: string }>();
  const counts = await env.DB.batch([
    env.DB.prepare("SELECT COUNT(*) AS n FROM eratv_regs"),
    env.DB.prepare("SELECT COUNT(*) AS n FROM eradis_docs"),
    env.DB.prepare("SELECT COUNT(*) AS n FROM rinf_sol"),
    env.DB.prepare("SELECT COUNT(*) AS n FROM vkm"),
  ]);
  const n = (i: number) => (counts[i].results[0] as { n: number } | undefined)?.n ?? 0;
  const manifest = row ? JSON.parse(row.value) : null;
  return json(
    { ok: true, updatedAt: manifest?.updatedAt ?? null, endpoint: manifest?.endpoint ?? null,
      counts: { eratvRegistrations: n(0), eradisDocuments: n(1), rinfSections: n(2), vkm: n(3) } },
    200, "public, max-age=300");
}

export async function mirror(env: Env): Promise<Response> {
  const row = await env.DB.prepare("SELECT value FROM meta WHERE key = 'manifest'").first<{ value: string }>();
  const runs = await env.DB.prepare(
    "SELECT repo, fetched_at, triples, bytes, sha256, r2_key FROM mirror_runs ORDER BY fetched_at DESC LIMIT 200").all();
  return json({ manifest: row ? JSON.parse(row.value) : null, runs: runs.results }, 200, "public, max-age=300");
}

const REPO = /^[A-Za-z0-9-]{2,40}$/;
const FILE = /^(latest|\d{4}-\d{2}-\d{2})\.nt\.gz$/;

/** Raw N-Triples dumps (our exact copy of ERA's repositories), streamed from R2. */
export async function dumpFile(env: Env, repo: string, file: string, request: Request): Promise<Response> {
  if (!REPO.test(repo) || !FILE.test(file)) throw new HttpError(400, "invalid dump path");
  const key = `dumps/${repo}/${file}`;
  const obj = request.method === "HEAD" ? await env.MIRROR.head(key) : await env.MIRROR.get(key);
  if (!obj) throw new HttpError(404, "no such dump");
  const h = new Headers();
  h.set("Content-Type", "application/gzip");
  h.set("Content-Disposition", `attachment; filename="${repo}-${file}"`);
  h.set("Content-Length", String(obj.size));
  h.set("ETag", obj.httpEtag);
  h.set("Cache-Control", file.startsWith("latest") ? "public, max-age=3600" : "public, max-age=604800, immutable");
  return new Response("body" in obj ? (obj as R2ObjectBody).body : null, { headers: h });
}

export async function snapshot(env: Env): Promise<Response> {
  const obj = await env.MIRROR.get("snapshots/eratv.json.gz");
  if (!obj) throw new HttpError(404, "no snapshot yet");
  return new Response(obj.body, {
    headers: { "Content-Type": "application/gzip", "Cache-Control": "public, max-age=3600", ETag: obj.httpEtag },
  });
}

/** Faceted search. Facets: ms, status, cat, sub, and any parameter as p.<key>=<value> (repeatable, AND). */
export async function search(env: Env, url: URL): Promise<Response> {
  const where: string[] = [];
  const args: unknown[] = [];
  const q = (url.searchParams.get("q") ?? "").trim();
  if (q.length > 200) throw new HttpError(400, "q too long");
  if (q) {
    const i = args.length + 1;
    where.push(`(id LIKE ?${i} OR name LIKE ?${i} OR platform LIKE ?${i} OR ein LIKE ?${i} OR mfr LIKE ?${i})`);
    args.push(`%${q.replace(/[%_]/g, "")}%`);
  }
  for (const col of ["ms", "status", "cat", "sub", "type", "ver"]) {
    const vals = url.searchParams.getAll(col).filter(Boolean);
    if (vals.length) {
      where.push(`${col} IN (${vals.map((_, i) => `?${args.length + i + 1}`).join(",")})`);
      args.push(...vals);
    }
  }
  let pn = 0;
  for (const [k, v] of url.searchParams) {
    if (!k.startsWith("p.")) continue;
    if (++pn > 8) throw new HttpError(400, "at most 8 parameter filters");
    where.push(`id IN (SELECT reg FROM eratv_values WHERE k = ?${args.length + 1} AND v = ?${args.length + 2})`);
    args.push(k.slice(2), v);
  }
  const limit = intParam(url, "limit", 50, 1, 500);
  const offset = intParam(url, "offset", 0, 0, 100000);
  const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const [rows, total] = await env.DB.batch([
    env.DB.prepare(`SELECT ${SUMMARY_COLS} FROM eratv_regs ${w} ORDER BY id LIMIT ${limit} OFFSET ${offset}`).bind(...args),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM eratv_regs ${w}`).bind(...args),
  ]);
  return json({ total: (total.results[0] as { n: number }).n, limit, offset, results: rows.results });
}

/** Value counts for one parameter (or a summary column), to build facet pickers. */
export async function facet(env: Env, url: URL): Promise<Response> {
  const k = url.searchParams.get("k") ?? "";
  if (["ms", "status", "cat", "sub"].includes(k)) {
    const r = await env.DB.prepare(`SELECT ${k} AS v, COUNT(*) AS n FROM eratv_regs GROUP BY ${k} ORDER BY n DESC LIMIT 300`).all();
    return json({ k, values: r.results });
  }
  if (!/^[A-Za-z0-9]{2,80}$/.test(k)) throw new HttpError(400, "invalid parameter key");
  const r = await env.DB.prepare(
    "SELECT v, COUNT(DISTINCT reg) AS n FROM eratv_values WHERE k = ? GROUP BY v ORDER BY n DESC LIMIT 300").bind(k).all();
  return json({ k, values: r.results });
}

export async function params(env: Env): Promise<Response> {
  const r = await env.DB.prepare("SELECT k, label, idx, section, unit, comment FROM eratv_params ORDER BY ord").all();
  return json({ params: r.results });
}

type Restr = [string, number];
interface HistEntry { restr?: Restr[]; note?: number; [k: string]: unknown }

/** Registrations are stored compactly: restriction and note texts by id in eratv_texts (split into parts). */
async function loadReg(env: Env, id: string): Promise<Record<string, unknown>> {
  const row = await env.DB.prepare("SELECT json FROM eratv_regs WHERE id = ?").bind(id).first<{ json: string }>();
  if (!row) throw new HttpError(404, "no such registration");
  const reg = JSON.parse(row.json) as Record<string, unknown> & { restr?: Restr[]; note?: number; hist?: HistEntry[] };
  const ids = new Set<number>();
  const collect = (x: { restr?: Restr[]; note?: number }) => {
    for (const [, t] of x.restr ?? []) if (t >= 0) ids.add(t);
    if (typeof x.note === "number" && x.note >= 0) ids.add(x.note);
  };
  collect(reg);
  (reg.hist ?? []).forEach(collect);
  const texts = new Map<number, string>();
  if (ids.size) {
    const list = [...ids];
    const rows = await env.DB.prepare(
      `SELECT id, part, text FROM eratv_texts WHERE id IN (${list.map(() => "?").join(",")}) ORDER BY id, part`,
    ).bind(...list).all<{ id: number; part: number; text: string }>();
    for (const r of rows.results) texts.set(r.id, (texts.get(r.id) ?? "") + r.text);
  }
  const expand = (x: { restr?: Restr[]; note?: number }) => {
    const out: Record<string, unknown> = { ...x };
    if (x.restr) out.restr = x.restr.map(([cfg, t]) => ({ cfg, t: texts.get(t) ?? "" }));
    if (typeof x.note === "number") out.note = x.note >= 0 ? texts.get(x.note) ?? "" : "";
    return out;
  };
  return { ...expand(reg), hist: (reg.hist ?? []).map(expand) };
}

export async function registration(env: Env, id: string): Promise<Response> {
  return json(await loadReg(env, id));
}

/** Registrations of one type version (all member states) or of one type (all versions). */
export async function family(env: Env, url: URL): Promise<Response> {
  const ver = url.searchParams.get("ver");
  const type = url.searchParams.get("type");
  if (!ver && !type) throw new HttpError(400, "give ver or type");
  const r = await env.DB.prepare(`SELECT ${SUMMARY_COLS} FROM eratv_regs WHERE ${ver ? "ver" : "type"} = ? ORDER BY id`)
    .bind(ver ?? type).all();
  return json({ results: r.results });
}

type Values = Record<string, string[]>;

function flat(reg: Record<string, unknown>): Values {
  const out: Values = {};
  for (const [k, v] of Object.entries((reg.p ?? {}) as Values)) out[k] = [...v];
  for (const [k, entries] of Object.entries((reg.cp ?? {}) as Record<string, [string, string[]][]>))
    out[k] = [...(out[k] ?? []), ...entries.map(([cfg, vals]) => `${cfg}: ${vals.join(", ")}`)];
  return out;
}

/** Side-by-side comparison; `differs` lists the parameter keys whose value sets are not all equal. */
export async function compare(env: Env, url: URL): Promise<Response> {
  const ids = (url.searchParams.get("ids") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (ids.length < 2 || ids.length > 12) throw new HttpError(400, "give 2–12 ids");
  const regs = await Promise.all(ids.map((id) => loadReg(env, decodeURIComponent(id))));
  const values = regs.map(flat);
  const keys = [...new Set(values.flatMap((v) => Object.keys(v)))];
  const sig = (v: string[] | undefined) => JSON.stringify([...(v ?? [])].sort());
  const differs = keys.filter((k) => new Set(values.map((v) => sig(v[k]))).size > 1);
  return json({
    ids,
    registrations: regs.map((r, i) => ({ id: r.id, ver: r.ver, ms: r.ms, name: r.name, status: r.status, ein: r.ein, values: values[i] })),
    differs,
  });
}

export async function certificates(env: Env, id: string): Promise<Response> {
  const reg = await loadReg(env, id);
  const r = await env.DB.prepare(
    `SELECT c.raw, d.iri, d.kind, d.ident, d.title, d.issued, d.valid, d.state, d.url, d.bodies
       FROM eratv_certs c JOIN eradis_docs d ON d.norm = c.norm WHERE c.reg = ? ORDER BY c.raw`).bind(id).all();
  const matched = new Set(r.results.map((x) => (x as { raw: string }).raw));
  const certs = ((reg.certs ?? []) as string[]).map((raw) => ({
    raw, matches: r.results.filter((x) => (x as { raw: string }).raw === raw),
  }));
  return json({ id, certificates: certs, matched: matched.size, total: certs.length });
}

const COUNTRY = /^[A-Z]{3}$/;

export async function routeCompat(env: Env, id: string, url: URL): Promise<Response> {
  const reg = await loadReg(env, id);
  const codes: VehicleCodes = {};
  const rows = await env.DB.prepare("SELECT k, v FROM eratv_codes WHERE reg = ?").bind(id).all<{ k: string; v: string }>();
  for (const { k, v } of rows.results) ((codes as Record<string, string[]>)[k] ??= []).push(v);
  const country = (url.searchParams.get("country") ?? String(reg.ms ?? "")).toUpperCase();
  if (!COUNTRY.test(country)) throw new HttpError(400, "country must be an ISO 3166 alpha-3 code");
  const limit = intParam(url, "limit", 200, 0, 2000);
  const filter = url.searchParams.get("status");
  const sols = await env.DB.prepare(
    "SELECT id, label, country, im, length_km, op_start, op_end, gauges, gaugings, energy, tds, etcs, cpw, max_speed FROM rinf_sol WHERE country = ?",
  ).bind(country).all<Record<string, unknown>>();
  const parse = (x: unknown) => (typeof x === "string" && x.startsWith("[") ? (JSON.parse(x) as string[]) : []);
  const results = sols.results.map((s) => {
    const sec: Section = {
      id: String(s.id), label: String(s.label ?? ""), country, im: String(s.im ?? ""), length_km: Number(s.length_km ?? 0),
      op_start: String(s.op_start ?? ""), op_end: String(s.op_end ?? ""), gauges: parse(s.gauges), gaugings: parse(s.gaugings),
      energy: parse(s.energy), tds: parse(s.tds), etcs: parse(s.etcs), cpw: parse(s.cpw), max_speed: (s.max_speed as number) ?? null,
    };
    return { ...evaluate(codes, sec), km: sec.length_km, sec };
  });
  const summary = summarise(results);
  const order = { fail: 0, unknown: 1, ok: 2, na: 3 };
  const listed = results
    .filter((r) => !filter || r.overall === filter)
    .sort((a, b) => order[a.overall] - order[b.overall] || b.km - a.km)
    .slice(0, limit)
    .map((r) => ({ id: r.sec.id, label: r.sec.label, from: r.sec.op_start, to: r.sec.op_end, km: r.km, maxSpeed: r.sec.max_speed,
      overall: r.overall, by: r.by,
      line: { gauges: r.sec.gauges, gaugings: r.sec.gaugings, energy: r.sec.energy, tds: r.sec.tds, etcs: r.sec.etcs, cpw: r.sec.cpw } }));
  const countries = await env.DB.prepare("SELECT country, COUNT(*) AS n FROM rinf_sol GROUP BY country ORDER BY country").all();
  return json({
    id, country, vehicle: codes, criteria: CRITERIA, summary, sections: listed, countries: countries.results,
    disclaimer: "Indicative comparison of published ERATV and RINF values (gauge, gauging, energy, train detection, train protection). Not a route compatibility check under Directive (EU) 2016/797 Art. 23.",
  });
}

export async function vkm(env: Env, url: URL): Promise<Response> {
  const code = (url.searchParams.get("code") ?? "").trim().toUpperCase();
  if (!/^[A-Z0-9-]{1,12}$/.test(code)) throw new HttpError(400, "invalid code");
  const r = await env.DB.prepare("SELECT code, org, country, status FROM vkm WHERE code = ?").bind(code).all();
  return json({ code, results: r.results });
}
