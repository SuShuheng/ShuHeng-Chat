#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root/web"
./node_modules/.bin/tsc --ignoreConfig --strict --target es2022 --module nodenext --outDir .check/panes src/app/paneLayout.ts
node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { measurePanes, resizePane, paneRange, sanitizePaneSizes } from './.check/panes/paneLayout.js'
for(const width of [0,1,360,767,768,811,1024,1180,1307,1600]) {
  for (const show of [{left:true,right:true},{left:false,right:true},{left:true,right:false},{left:false,right:false}]) {
    for(const sizes of [{left:0.225,right:0.245},{left:0.49,right:0.49},{left:0.48,right:0.15}]) {
      const pane=measurePanes(width,sizes,show)
      assert(pane.center>=width/2)
      assert.equal(pane.left+pane.right+pane.center,width)
      for (const side of ['left','right']) {
        const other=side==='left'?'right':'left'
        for (const target of [-500,10,300,1_000_000]) {
          const desired=resizePane(side,target,sizes,pane,show)
          const next=measurePanes(width,desired,show)
          if (show[other]) assert.equal(next[other],pane[other])
          assert(next.center>=width/2)
          assert(next[side]<=paneRange(side,pane).max)
        }
      }
    }
  }
}
assert.deepEqual(sanitizePaneSizes({left:NaN,right:-1}),{left:.225,right:.245})
console.log('PASS 50% hard floor, rounded widths, both drag directions, collapse/reopen, invalid prefs and rotation')
JS
