/** railcert-data: public read-only API over our mirror of ERA's knowledge graphs. See README.md. */
import * as api from "./api";
import type { Env } from "./api";
import { HttpError, cors, errorResponse, regId, withHeaders } from "./http";

async function route(request: Request, env: Env, url: URL): Promise<Response> {
  const p = url.pathname.replace(/\/+$/, "") || "/";
  if (p === "/" || p === "/api") {
    return api.health(env);
  }
  if (p === "/api/health") return api.health(env);
  if (p === "/api/mirror") return api.mirror(env);
  let m = p.match(/^\/api\/mirror\/dumps\/([^/]+)\/([^/]+)$/);
  if (m) return api.dumpFile(env, m[1], m[2], request);
  if (p === "/api/eratv/snapshot") return api.snapshot(env);
  if (p === "/api/eratv/params") return api.params(env);
  if (p === "/api/eratv/search") return api.search(env, url);
  if (p === "/api/eratv/facet") return api.facet(env, url);
  if (p === "/api/eratv/family") return api.family(env, url);
  if (p === "/api/eratv/compare") return api.compare(env, url);
  if (p === "/api/vkm") return api.vkm(env, url);
  m = p.match(/^\/api\/eratv\/registrations\/([^/]+)(?:\/(certificates|route-compat))?$/);
  if (m) {
    const id = regId(m[1]);
    if (m[2] === "certificates") return api.certificates(env, id);
    if (m[2] === "route-compat") return api.routeCompat(env, id, url);
    return api.registration(env, id);
  }
  return errorResponse(404, "not found");
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const c = cors(env, request);
    if (request.method === "OPTIONS") return withHeaders(new Response(null, { status: 204 }), c);
    if (request.method !== "GET" && request.method !== "HEAD") return withHeaders(errorResponse(405, "read-only API"), c);
    const url = new URL(request.url);
    if (env.LIMITER) {
      const key = request.headers.get("CF-Connecting-IP") ?? "anon";
      const { success } = await env.LIMITER.limit({ key });
      if (!success) return withHeaders(errorResponse(429, "too many requests; try again in a minute"), { ...c, "Retry-After": "60" });
    }
    // Edge cache for GETs (responses are public and identical for everyone).
    const cache = (globalThis as { caches?: CacheStorage }).caches?.default;
    const cacheable = request.method === "GET" && !url.pathname.startsWith("/api/mirror/dumps/");
    if (cache && cacheable) {
      const hit = await cache.match(request);
      if (hit) return withHeaders(hit, c);
    }
    let res: Response;
    try {
      res = await route(request, env, url);
    } catch (err) {
      if (err instanceof HttpError) res = errorResponse(err.status, err.message);
      else {
        console.error("unhandled", err);
        res = errorResponse(500, "internal error");
      }
    }
    if (cache && cacheable && res.status === 200 && (res.headers.get("Cache-Control") ?? "").includes("public"))
      ctx.waitUntil(cache.put(request, res.clone()));
    return withHeaders(res, c);
  },
} satisfies ExportedHandler<Env>;
