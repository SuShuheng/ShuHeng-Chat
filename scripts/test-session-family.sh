#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root/web"
./node_modules/.bin/tsc --noEmit false --outDir .check/family -p tsconfig.json
node ../scripts/test-session-family.mjs
