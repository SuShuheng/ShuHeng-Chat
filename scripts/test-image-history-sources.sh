#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../web"
mkdir -p .check
tmp="$(mktemp -d "$PWD/.check/image-history.XXXXXXXX")"
trap 'rm -r -- "$tmp"' EXIT
./node_modules/.bin/tsc --ignoreConfig --strict --noImplicitReturns --skipLibCheck --target ESNext --module NodeNext \
    --rootDir src --outDir "$tmp" src/env.d.ts src/services/chat/imageJobs.ts src/services/chat/imageHistorySources.ts
node ../scripts/test-image-history-sources.mjs "$tmp"
