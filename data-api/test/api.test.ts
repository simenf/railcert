import { env } from "cloudflare:workers";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import worker from "../src/index";
import type { Env } from "../src/api";
import { loadFixture } from "./fixture";

async function get(path: string, init?: RequestInit): Promise<Response> {
  const ctx = createExecutionContext();
  const res = await worker.fetch(new Request(`https://data.test${path}`, init), env as unknown as Env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

beforeAll(async () => {
  await loadFixture(env.DB);
  await env.MIRROR.put("dumps/ERATV-KG/latest.nt.gz", new Uint8Array([31, 139, 8, 0]));
});

describe("railcert-data API", () => {
  it("reports health with counts and is CORS-open", async () => {
    const res = await get("/api/health", { headers: { Origin: "https://rail.simenf.com" } });
    expect(res.status).toBe(200);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    const body = (await res.json()) as { counts: Record<string, number>; updatedAt: string };
    expect(body.counts.eratvRegistrations).toBe(2);
    expect(body.updatedAt).toBe("2026-11-29T00:00:00Z");
  });

  it("is read-only", async () => {
    expect((await get("/api/health", { method: "POST" })).status).toBe(405);
    expect((await get("/api/health", { method: "OPTIONS" })).status).toBe(204);
  });

  it("searches with text and parameter facets", async () => {
    const all = (await (await get("/api/eratv/search?q=euro")).json()) as { total: number };
    expect(all.total).toBe(2);
    const dc = (await (await get(`/api/eratv/search?p.energySupplySystem=${encodeURIComponent("DC 1.5kV")}`)).json()) as { total: number; results: { id: string }[] };
    expect(dc.total).toBe(1);
    expect(dc.results[0].id).toBe("11-001-0001-3-003-FRA");
    const ms = (await (await get("/api/eratv/search?ms=BEL")).json()) as { total: number };
    expect(ms.total).toBe(1);
  });

  it("rejects bad input", async () => {
    expect((await get("/api/eratv/search?limit=99999")).status).toBe(400);
    expect((await get("/api/eratv/registrations/%3Cscript%3E")).status).toBe(400);
    expect((await get("/api/eratv/registrations/nope-nope")).status).toBe(404);
    expect((await get("/api/eratv/compare?ids=only-one")).status).toBe(400);
    expect((await get("/api/mirror/dumps/ERATV-KG/..%2Fsecret")).status).toBe(400);
  });

  it("returns a registration and its family", async () => {
    const r = (await (await get("/api/eratv/registrations/11-001-0001-3-003-BEL")).json()) as { id: string; p: Record<string, string[]> };
    expect(r.id).toBe("11-001-0001-3-003-BEL");
    expect(r.p.gaugingProfile).toEqual(["G1"]);
    const full = r as unknown as { restr: { cfg: string; t: string }[]; note: string; hist: { restr: { t: string }[] }[] };
    expect(full.restr).toEqual([{ cfg: "1435mm", t: "No traffic on the HSL." }]);
    expect(full.note).toBe("Equipped with TBL1+.");
    expect(full.hist[0].restr[0].t).toBe("No traffic on the HSL.");
    const fam = (await (await get("/api/eratv/family?ver=11-001-0001-3-003")).json()) as { results: unknown[] };
    expect(fam.results).toHaveLength(2);
  });

  it("compares registrations and lists differing parameters", async () => {
    const c = (await (await get("/api/eratv/compare?ids=11-001-0001-3-003-BEL,11-001-0001-3-003-FRA")).json()) as { differs: string[] };
    expect(c.differs).toEqual(["energySupplySystem"]);
  });

  it("links certificates to ERADIS documents", async () => {
    const c = (await (await get("/api/eratv/registrations/11-001-0001-3-003-BEL/certificates")).json()) as {
      matched: number; total: number; certificates: { raw: string; matches: { url: string }[] }[];
    };
    expect(c.total).toBe(2);
    expect(c.matched).toBe(1);
    expect(c.certificates.find((x) => x.raw.startsWith("0474"))!.matches[0].url).toContain("eradis.era.europa.eu");
  });

  it("checks route compatibility against RINF sections in the authorising country", async () => {
    const r = (await (await get("/api/eratv/registrations/11-001-0001-3-003-BEL/route-compat")).json()) as {
      country: string; summary: { sections: number; ok: { sections: number }; fail: { sections: number }; unknown: { sections: number } };
      sections: { id: string; overall: string }[];
    };
    expect(r.country).toBe("BEL");
    expect(r.summary.sections).toBe(3);
    expect(r.summary.ok.sections).toBe(1);
    expect(r.summary.fail.sections).toBe(1);
    expect(r.sections[0].id).toBe("SOL-DC");
    expect((await get("/api/eratv/registrations/11-001-0001-3-003-BEL/route-compat?country=xx")).status).toBe(400);
  });

  it("streams raw dumps from R2", async () => {
    const res = await get("/api/mirror/dumps/ERATV-KG/latest.nt.gz");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/gzip");
    await res.arrayBuffer();
    expect((await get("/api/mirror/dumps/ERATV-KG/2020-01-01.nt.gz")).status).toBe(404);
  });

  it("looks up vehicle keeper markings", async () => {
    const v = (await (await get("/api/vkm?code=aae")).json()) as { results: { org: string }[] };
    expect(v.results[0].org).toBe("AAE GmbH");
  });
});
