#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.local/bin:$PATH"
dir="$(mktemp -d)"
trap 'rm -f "$dir/"{module.modulemap,main.swift,stored.zip,deflate.zip,tampered.zip,oversized.zip,untrusted.txt,archive-test}; rmdir "$dir"' EXIT
printf 'module zlib [system] { header "/usr/include/zlib.h" link "z" export * }\n' > "$dir/module.modulemap"
python3 - "$dir" <<'PY'
import pathlib, sys, zipfile
d=pathlib.Path(sys.argv[1])
for name,mode in [('stored',zipfile.ZIP_STORED),('deflate',zipfile.ZIP_DEFLATED),('oversized',zipfile.ZIP_DEFLATED)]:
    with zipfile.ZipFile(d/(name+'.zip'),'w',compression=mode) as z:
        z.writestr('pages/full.md','Page 41: kept' if name!='oversized' else 'x'*360001)
        z.writestr('../../untrusted.txt','must never be written to disk')
bad=bytearray((d/'stored.zip').read_bytes())
bad[bad.index(b'Page 41: kept')]=ord('X')
(d/'tampered.zip').write_bytes(bad)
PY
cat > "$dir/main.swift" <<'SWIFT'
import Foundation
enum MinerUDocument {
    enum Failure: Error {case invalidResult, resultTooLarge, noText}
}
let dir=URL(fileURLWithPath:CommandLine.arguments[1])
func item(_ name:String) throws -> String {
    try MinerUArchive.markdown(Data(contentsOf:dir.appendingPathComponent(name+".zip")))
}
let stored=try item("stored")
let deflated=try item("deflate")
precondition(stored == "Page 41: kept" && deflated == stored)
do {_ = try item("tampered");fatalError("bad CRC accepted")}
catch MinerUDocument.Failure.invalidResult {}
do {_ = try item("oversized");fatalError("oversized member accepted")}
catch MinerUDocument.Failure.resultTooLarge {}
print("PASS precision ZIP: stored, DEFLATE, CRC and bounded Markdown-only extraction")
SWIFT
swiftc -I "$dir" ios/Sources/SeekDeck/MinerUArchive.swift "$dir/main.swift" -o "$dir/archive-test"
"$dir/archive-test" "$dir"
