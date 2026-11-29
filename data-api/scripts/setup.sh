#!/usr/bin/env bash
# One-time Cloudflare setup for the ERA mirror (run from your machine, logged in with `npx wrangler login`).
# Creates the R2 bucket and the D1 database, then tells you what to paste into wrangler.jsonc and GitHub.
set -euo pipefail
cd "$(dirname "$0")/.."
npm install --no-audit --no-fund >/dev/null
echo "== R2 bucket railcert-era-mirror (raw dumps + snapshot; private, served only through the Worker)"
npx wrangler r2 bucket create railcert-era-mirror || echo "(already exists)"
echo "== D1 database railcert-era"
npx wrangler d1 create railcert-era || echo "(already exists; see: npx wrangler d1 list)"
cat <<'MSG'

Next:
 1. Paste the database_id printed above into env.production.d1_databases in data-api/wrangler.jsonc
    (leave the top-level placeholder as it is).
 2. Load the schema:   npx wrangler d1 execute railcert-era --env production --remote --file schema.sql
 3. Deploy the Worker: npx wrangler deploy --env production   (creates data.rail.simenf.com)
 4. GitHub → Settings → Secrets → Actions:
      CLOUDFLARE_API_TOKEN   token with Workers Scripts, D1 and Workers R2 Storage edit (already used by deploy-ask)
      CLOUDFLARE_ACCOUNT_ID
      R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY   an R2 API token (Object Read & Write on railcert-era-mirror);
                             needed for the ERADIS and RINF dumps, which are larger than wrangler's 300 MB upload limit
 5. Run the "Mirror ERA knowledge graphs" workflow once by hand with weekly = yes.
MSG
