import { defineConfig } from "vitest/config";
import { cloudflareTest } from "@cloudflare/vitest-plugin";

export default defineConfig({
  plugins: [
    cloudflareTest({
      main: "./src/index.ts",
      miniflare: {
        compatibilityDate: "2026-11-01",
        d1Databases: ["DB"],
        r2Buckets: ["MIRROR"],
        bindings: { ALLOWED_ORIGINS: "*" },
      },
    }),
  ],
  test: { root: ".", include: ["test/**/*.test.ts"] },
});
