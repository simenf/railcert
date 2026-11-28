import { type Provider, DEFAULT_OPENROUTER_BASE_URL, estimateQuestionUsd, modelLabel, providerOf } from "./models";

/** Bindings and vars (see wrangler.jsonc and CONTRACT.md). VECTORS and AI are optional: absent in local dev. */
export interface Env {
  DB: D1Database;
  FILES: R2Bucket;
  ASSETS?: Fetcher;
  VECTORS?: VectorizeIndex;
  AI?: Ai;
  MODEL?: string;
  LLM_BASE_URL?: string;
  USE_VECTORS?: string;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  /** Refuse to serve anything when the Access vars are missing (fail closed). Missing/empty counts as "1"; only "0" opens it (local dev). */
  REQUIRE_ACCESS?: string;
  OPENROUTER_API_KEY?: string;
  /** Google AI Studio key for `google-ai/*` models (secret). Unset = those models are hidden and refused. */
  GOOGLE_API_KEY?: string;
  /** Optional override of the Google OpenAI-compatible base URL (tests, mocks). */
  GOOGLE_BASE_URL?: string;
  /** Optional comma-separated allow-list for the `model` override in /api/ask. Empty = only MODEL is accepted (default-deny). */
  ALLOWED_MODELS?: string;
  /** Optional: public origin sent as HTTP-Referer to OpenRouter. */
  APP_URL?: string;
}

export const DEFAULT_MODEL = "meta/muse-ember";

export interface ModelChoice {
  id: string;
  label: string;
  default: boolean;
  provider: Provider;
  /** Estimated USD for a typical question at today's list price (see models.ts); absent if unknown. */
  est_usd?: number;
}

/**
 * The default model first, then the other ALLOWED_MODELS, without duplicates. Google AI Studio
 * models are left out while GOOGLE_API_KEY is not set (they could not answer).
 */
export function modelChoices(env: { MODEL?: string; ALLOWED_MODELS?: string; GOOGLE_API_KEY?: string }): ModelChoice[] {
  const def = env.MODEL || DEFAULT_MODEL;
  const ids = [def, ...(env.ALLOWED_MODELS ?? "").split(",").map((s) => s.trim()).filter(Boolean)];
  return [...new Set(ids)]
    .filter((id) => id === def || providerOf(id) !== "google" || !!env.GOOGLE_API_KEY)
    .map((id) => {
      const c: ModelChoice = { id, label: modelLabel(id), default: id === def, provider: providerOf(id) };
      const est = estimateQuestionUsd(id);
      if (est != null) c.est_usd = Math.round(est * 1e4) / 1e4;
      return c;
    });
}
export const DEFAULT_LLM_BASE_URL = DEFAULT_OPENROUTER_BASE_URL;

export function vectorsEnabled(env: Env): boolean {
  return env.USE_VECTORS === "1" && !!env.VECTORS && !!env.AI;
}
