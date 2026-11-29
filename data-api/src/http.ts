export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export function cors(env: { ALLOWED_ORIGINS?: string }, request: Request): Record<string, string> {
  const allowed = (env.ALLOWED_ORIGINS ?? "*").split(",").map((s) => s.trim());
  const origin = request.headers.get("Origin") ?? "";
  const allow = allowed.includes("*") ? "*" : allowed.includes(origin) ? origin : "";
  return allow
    ? { "Access-Control-Allow-Origin": allow, "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS", "Access-Control-Max-Age": "86400", Vary: "Origin" }
    : {};
}

/** Public data, cached at the edge for an hour; the mirror refreshes nightly. */
export function json(data: unknown, status = 200, cache = "public, max-age=3600"): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": status === 200 ? cache : "no-store" },
  });
}

export function errorResponse(status: number, message: string): Response {
  return json({ error: message }, status);
}

export function withHeaders(res: Response, extra: Record<string, string>): Response {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(extra)) out.headers.set(k, v);
  out.headers.set("X-Content-Type-Options", "nosniff");
  out.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  out.headers.set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
  return out;
}

export function intParam(url: URL, name: string, def: number, min: number, max: number): number {
  const raw = url.searchParams.get(name);
  if (raw === null || raw === "") return def;
  const v = Number(raw);
  if (!Number.isInteger(v) || v < min || v > max) throw new HttpError(400, `${name} must be an integer ${min}–${max}`);
  return v;
}

const ID = /^[A-Za-z0-9*%() .,_-]{3,120}$/;
export function regId(raw: string): string {
  const id = decodeURIComponent(raw);
  if (!ID.test(id)) throw new HttpError(400, "invalid registration id");
  return id;
}
