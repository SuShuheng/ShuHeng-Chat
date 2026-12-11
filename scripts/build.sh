#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root/web"
pnpm install --frozen-lockfile --ignore-scripts
pnpm type
pnpm build
python3 - "$root" <<'PY'
from pathlib import Path
import shutil,sys
root=Path(sys.argv[1]).resolve()
web=root/'ios/Sources/SeekDeck/Web'
if web.is_symlink() or web.parent.resolve()!=root/'ios/Sources/SeekDeck':
    raise RuntimeError('Unexpected bundled asset path')
if web.exists():
    shutil.rmtree(web)
shutil.copytree(root/'web/dist',web)
PY
cd "$root/ios"
xtool dev build -c release --ipa
