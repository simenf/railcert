#!/usr/bin/env bash
# Load the locally built mirror (python3 tools/era_mirror.py build) into the LOCAL D1 used by `npm run dev`.
set -euo pipefail
cd "$(dirname "$0")/.."
SQL=../build/era/sql
npx wrangler d1 execute railcert-era --local --file schema.sql
for ds in eratv eradis rinf vkm; do
  if [ -f "$SQL/$ds.sql" ]; then
    echo "loading $ds"
    npx wrangler d1 execute railcert-era --local --file "$SQL/$ds.sql" > /dev/null
  fi
done
if [ -f ../tools/data/eratv.json.gz ]; then
  npx wrangler r2 object put railcert-era-mirror/snapshots/eratv.json.gz --local --file ../tools/data/eratv.json.gz > /dev/null
fi
npx wrangler d1 execute railcert-era --local --command "INSERT OR REPLACE INTO meta (key, value) VALUES ('manifest', '{\"updatedAt\":\"local\",\"endpoint\":\"local build\"}')" > /dev/null
echo "local D1 loaded"
