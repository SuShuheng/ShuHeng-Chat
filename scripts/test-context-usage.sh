#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
export PATH="$root/tools/node-v24.11.1-linux-x64/bin:$PATH"
qa="$(mktemp -d)"
trap 'r=$?; if [[ "$qa" == /tmp/tmp.* ]]; then rm -rf -- "$qa"; fi; exit "$r"' EXIT
cd "$root/web"
./node_modules/.bin/tsc --ignoreConfig --target es2022 --module nodenext --lib es2022,dom --skipLibCheck --rootDir src --outDir "$qa" \
  src/env.d.ts src/services/chat/contextUsage.ts src/services/chat/branches.ts src/services/chat/billingUsage.ts
node "$root/scripts/test-context-usage.mjs" "$qa"
