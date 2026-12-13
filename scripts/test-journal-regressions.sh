#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
qa="$(mktemp -d)"
trap 'if [[ -n "$qa" && -d "$qa" ]]; then rm -rf -- "$qa"; fi' EXIT
cd "$root/web"
./node_modules/.bin/tsc --ignoreConfig --target es2022 --module commonjs --skipLibCheck --outDir "$qa" \
  src/services/chat/sync/journalExchange.ts src/services/chat/sync/journalMerge.ts
node "$root/scripts/test-journal-merge.cjs" "$qa/journalMerge.js"
node "$root/scripts/test-journal-exchange.cjs" "$qa/journalExchange.js"
