/**
 * Model catalogue: display names, which provider serves each id, list prices and per-question
 * cost estimates for the model picker. See CONTRACT.md ("Models and providers").
 *
 * Ids starting with `google-ai/` go straight to Google AI Studio (OpenAI-compatible endpoint,
 * key GOOGLE_API_KEY); everything else goes to OpenRouter (key OPENROUTER_API_KEY).
 */

export type Provider = "openrouter" | "google";

/** USD per 1M tokens. `from` (YYYY-MM-DD) = first day this price applies; omit for the oldest entry. */
export interface Price {
  in: number;
  out: number;
  cache: number;
  from?: string;
}

export interface ModelInfo {
  label: string;
  /** Newest first. */
  prices?: Price[];
}

export const GOOGLE_PREFIX = "google-ai/";
export const DEFAULT_GOOGLE_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai";
export const DEFAULT_OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";

/**
 * Prices checked 2026-11-28: OpenRouter /api/v1/models and aistudio.google.com/docs/pricing
 * (Standard tier). OpenRouter reports the real cost of every call, so its prices here are only
 * used for the picker's estimate. Google does not report cost: the Worker prices its usage from this table.
 */
export const MODELS: Record<string, ModelInfo> = {
  "meta/muse-ember": { label: "Meta Muse Ember", prices: [{ in: 0.1, out: 0.5, cache: 0.004 }] },
  "tencent/hy4-flash": { label: "Tencent Hy4 Flash", prices: [{ in: 0.035, out: 0.14, cache: 0.002 }] },
  "deepseek/deepseek-v4.1-flash-1017": { label: "DeepSeek V4.1 Flash", prices: [{ in: 0.15, out: 0.6, cache: 0.003 }] },
  "google-ai/gemini-4-neon": { label: "Gemini 4 Neon", prices: [{ in: 3, out: 15, cache: 0.15 }] },
  "google-ai/gemini-4-carbon": {
    label: "Gemini 4 Carbon",
    prices: [
      { in: 4, out: 20, cache: 0.2, from: "2026-12-01" },
      { in: 2, out: 10, cache: 0.1 },
    ],
  },
  "google-ai/gemini-4-hydrogen": { label: "Gemini 4 Hydrogen", prices: [{ in: 1.5, out: 7.5, cache: 0.075 }] },
  "google-ai/gemini-3.8-flash": {
    label: "Gemini 3.8 Flash",
    prices: [
      { in: 1.5, out: 7.5, cache: 0.15, from: "2027-01-01" },
      { in: 0.75, out: 3.75, cache: 0.075 },
    ],
  },
  "google-ai/gemini-3.5-flash-lite": { label: "Gemini 3.5 Flash-Lite", prices: [{ in: 0.3, out: 2.5, cache: 0.03 }] },
};

/**
 * A typical question, measured over the 40-question eval (tools/rag/eval): ~47k prompt tokens
 * over all agent rounds (about 60% of them served from the provider's prompt cache) and ~3.5k output tokens.
 */
export const TYPICAL_QUESTION = { prompt: 47_000, completion: 3_500, cachedShare: 0.6 };

export function providerOf(id: string): Provider {
  return id.startsWith(GOOGLE_PREFIX) ? "google" : "openrouter";
}

export function modelLabel(id: string): string {
  return MODELS[id]?.label ?? (providerOf(id) === "google" ? id.slice(GOOGLE_PREFIX.length) : id);
}

export function priceAt(id: string, day = new Date().toISOString().slice(0, 10)): Price | undefined {
  const ps = MODELS[id]?.prices;
  if (!ps?.length) return undefined;
  return ps.find((p) => !p.from || p.from <= day) ?? ps[ps.length - 1];
}

/** USD for the given token counts; undefined when the model has no price. */
export function costOf(id: string, t: { prompt: number; completion: number; cached?: number }, day?: string): number | undefined {
  const p = priceAt(id, day);
  if (!p) return undefined;
  const cached = Math.min(Math.max(t.cached ?? 0, 0), t.prompt);
  return ((t.prompt - cached) * p.in + cached * p.cache + t.completion * p.out) / 1e6;
}

/** Estimated USD for one typical question (see TYPICAL_QUESTION). */
export function estimateQuestionUsd(id: string, day?: string): number | undefined {
  const q = TYPICAL_QUESTION;
  return costOf(id, { prompt: q.prompt, completion: q.completion, cached: q.prompt * q.cachedShare }, day);
}

export interface ProviderEnv {
  OPENROUTER_API_KEY?: string;
  GOOGLE_API_KEY?: string;
  LLM_BASE_URL?: string;
  GOOGLE_BASE_URL?: string;
}

export interface ResolvedModel {
  provider: Provider;
  baseUrl: string;
  apiKey: string | undefined;
  keyName: "OPENROUTER_API_KEY" | "GOOGLE_API_KEY";
  /** id as the provider knows it (prefix removed for Google). */
  model: string;
}

export function resolveModel(env: ProviderEnv, id: string): ResolvedModel {
  if (providerOf(id) === "google") {
    return {
      provider: "google",
      baseUrl: env.GOOGLE_BASE_URL || DEFAULT_GOOGLE_BASE_URL,
      apiKey: env.GOOGLE_API_KEY,
      keyName: "GOOGLE_API_KEY",
      model: id.slice(GOOGLE_PREFIX.length),
    };
  }
  return {
    provider: "openrouter",
    baseUrl: env.LLM_BASE_URL || DEFAULT_OPENROUTER_BASE_URL,
    apiKey: env.OPENROUTER_API_KEY,
    keyName: "OPENROUTER_API_KEY",
    model: id,
  };
}
