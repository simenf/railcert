import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { parseAskBody } from "../src/agent";
import { runTool, type ToolContext } from "../src/tools";
import { contentTypeFor, fileCsp } from "../src/files";
import type { Env } from "../src/env";

const msgs = [{ role: "user", content: "hi" }];

describe("model override is default-deny", () => {
  const e = (o: Partial<Env>) => ({ MODEL: "cfg/model", ...o }) as Env;
  it("uses MODEL when no model is given", () => {
    expect(parseAskBody({ messages: msgs }, e({})).model).toBe("cfg/model");
  });
  it("accepts naming the configured model", () => {
    expect(parseAskBody({ messages: msgs, model: "cfg/model" }, e({})).model).toBe("cfg/model");
  });
  it("rejects any other model when ALLOWED_MODELS is unset or empty", () => {
    for (const allowed of [undefined, "", " , "]) {
      expect(() => parseAskBody({ messages: msgs, model: "openai/o9-pro" }, e({ ALLOWED_MODELS: allowed }))).toThrow("model not allowed");
    }
  });
  it("accepts only listed models when ALLOWED_MODELS is set", () => {
    const env2 = e({ ALLOWED_MODELS: "a/one, b/two" });
    expect(parseAskBody({ messages: msgs, model: "b/two" }, env2).model).toBe("b/two");
    expect(parseAskBody({ messages: msgs, model: "cfg/model" }, env2).model).toBe("cfg/model");
    expect(() => parseAskBody({ messages: msgs, model: "c/three" }, env2)).toThrow("model not allowed");
  });
});

describe("tool dispatch", () => {
  const ctx: ToolContext = { env: env as unknown as Env, seen: new Map(), texts: new Map() };
  it("does not resolve Object.prototype names as tools", async () => {
    for (const name of ["constructor", "toString", "__proto__", "hasOwnProperty", "valueOf"]) {
      const r = await runTool(ctx, name, "{}");
      expect(JSON.parse(r.result), name).toEqual({ error: `unknown tool ${name}` });
      expect(r.summary).toBe(`Unknown tool ${name}`);
    }
  });
});

describe("/files CSP", () => {
  it("sandboxes everything except PDF", () => {
    for (const key of ["a.html", "a.svg", "a.xml", "a.txt", "a.json", "a.png", "a.csv", "a.docx", "a.zip", "a.unknown", "noext"]) {
      expect(fileCsp(contentTypeFor(key)), key).toMatch(/^sandbox /);
      expect(fileCsp(contentTypeFor(key))).not.toContain("allow-scripts");
    }
    // arbitrary uploaded content types too, incl. case/params variations
    for (const ct of ["text/html", "TEXT/HTML; charset=utf-8", "application/xhtml+xml", "text/xml", "application/octet-stream", ""]) {
      expect(fileCsp(ct), ct).toMatch(/^sandbox /);
    }
    expect(fileCsp("application/pdf")).toBeNull();
    expect(fileCsp("Application/PDF; qs=1")).toBeNull();
    expect(fileCsp(contentTypeFor("x.PDF"))).toBeNull();
  });
});

describe("modelChoices", () => {
  it("lists the default first, then allowed models, without duplicates", async () => {
    const { modelChoices } = await import("../src/env");
    const r = modelChoices({ MODEL: "meta/muse-ember", ALLOWED_MODELS: " tencent/hy4-flash, meta/muse-ember ,deepseek/deepseek-v4.1-flash-1017," });
    expect(r.map((m) => m.id)).toEqual(["meta/muse-ember", "tencent/hy4-flash", "deepseek/deepseek-v4.1-flash-1017"]);
    expect(r[0]).toMatchObject({ id: "meta/muse-ember", label: "Meta Muse Ember", default: true, provider: "openrouter" });
    expect(r[0].est_usd).toBeGreaterThan(0.001);
    expect(r[0].est_usd).toBeLessThan(0.01);
    expect(r.filter((m) => m.default)).toHaveLength(1);
  });
  it("falls back to the built-in default with no config", async () => {
    const { modelChoices, DEFAULT_MODEL } = await import("../src/env");
    expect(modelChoices({})).toMatchObject([{ id: DEFAULT_MODEL, label: "Meta Muse Ember", default: true }]);
  });
  it("hides Google AI Studio models until GOOGLE_API_KEY is set", async () => {
    const { modelChoices } = await import("../src/env");
    const cfg = { MODEL: "meta/muse-ember", ALLOWED_MODELS: "google-ai/gemini-4-carbon,tencent/hy4-flash" };
    expect(modelChoices(cfg).map((m) => m.id)).toEqual(["meta/muse-ember", "tencent/hy4-flash"]);
    const withKey = modelChoices({ ...cfg, GOOGLE_API_KEY: "g" });
    expect(withKey.map((m) => m.id)).toEqual(["meta/muse-ember", "google-ai/gemini-4-carbon", "tencent/hy4-flash"]);
    expect(withKey[1]).toMatchObject({ label: "Gemini 4 Carbon", provider: "google" });
  });
});

describe("model catalogue", () => {
  it("routes google-ai/ ids to Google AI Studio and the rest to OpenRouter", async () => {
    const { resolveModel } = await import("../src/models");
    const env = { OPENROUTER_API_KEY: "o", GOOGLE_API_KEY: "g", LLM_BASE_URL: "https://or.test/v1" };
    expect(resolveModel(env, "google-ai/gemini-4-neon")).toEqual({
      provider: "google",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
      apiKey: "g",
      keyName: "GOOGLE_API_KEY",
      model: "gemini-4-neon",
    });
    expect(resolveModel(env, "meta/muse-ember")).toMatchObject({ provider: "openrouter", baseUrl: "https://or.test/v1", apiKey: "o", model: "meta/muse-ember" });
  });
  it("applies dated price changes on their day", async () => {
    const { priceAt } = await import("../src/models");
    expect(priceAt("google-ai/gemini-4-carbon", "2026-11-30")).toMatchObject({ in: 2, out: 10 });
    expect(priceAt("google-ai/gemini-4-carbon", "2026-12-01")).toMatchObject({ in: 4, out: 20 });
    expect(priceAt("unknown/model")).toBeUndefined();
  });
  it("prices cached prompt tokens at the cache rate", async () => {
    const { costOf } = await import("../src/models");
    // 1M prompt (400k cached) + 100k out on Gemini 4 Neon: 0.6*3 + 0.4*0.15 + 0.1*15
    expect(costOf("google-ai/gemini-4-neon", { prompt: 1e6, completion: 1e5, cached: 4e5 })).toBeCloseTo(1.8 + 0.06 + 1.5, 6);
    expect(costOf("nope", { prompt: 1, completion: 1 })).toBeUndefined();
  });
});
