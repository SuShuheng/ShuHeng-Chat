#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../web"
mkdir -p .check
tmp="$(mktemp -d "$PWD/.check/magpie-image.XXXXXXXX")"
trap 'rm -r -- "$tmp"' EXIT
./node_modules/.bin/tsc --ignoreConfig --strict --noImplicitReturns --skipLibCheck --target ESNext --module NodeNext \
    --rootDir src --outDir "$tmp" src/services/models/magpieImageBridge.ts
node ../scripts/test-magpie-image-bridge.mjs "$tmp/services/models/magpieImageBridge.js"
