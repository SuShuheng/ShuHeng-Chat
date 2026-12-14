#!/bin/sh
# Instrument a disposable copy only. Never add test globals to a distributable bundle.
set -eu
root=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
dest="$work/web"
mkdir "$dest"
ln -s "$root/ios" "$work/ios"
echo "Browser fixture in $dest/dist" >&2
(cd "$root/web"; tar --exclude=node_modules --exclude=dist -cf - .) | (cd "$dest"; tar xf -)
ln -s "$root/web/node_modules" "$dest/node_modules"
cd "$dest"
cat >>src/app/App.tsx <<'PROBE'

import {runBrowserTool as __tool} from '../services/chat/agentBrowser.js'
import {useAgentPreferences as __prefs} from '../services/chat/agentPreferences.js'
Object.assign(window,{__tool,__prefs,__browser:useCodePreview,__reconcile:reconcilePages})
PROBE
npm run build >&2
echo "$dest/dist"
