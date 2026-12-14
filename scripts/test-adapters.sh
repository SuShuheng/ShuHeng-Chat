#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root/web"
./node_modules/.bin/tsc --ignoreConfig --target es2022 --module nodenext --lib es2022,dom --skipLibCheck --outDir .check/adapters src/services/api/nativeBridge.ts src/services/api/compatible.ts src/services/api/sse.ts src/services/api/types.ts
if [[ "${1:-}" == "--plaintext-only" ]]; then
  node ../scripts/test-plaintext-responses.mjs
elif [[ "${1:-}" == "--body-batches-only" ]]; then
  node ../scripts/test-body-batches.mjs
else
  node ../scripts/test-plaintext-responses.mjs
  node ../scripts/test-body-batches.mjs
  node ../scripts/test-adapters.mjs
fi
