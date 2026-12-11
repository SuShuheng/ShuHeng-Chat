#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
python3 - <<'PY'
import pathlib,re
for path in pathlib.Path('ios/Sources/SeekDeck').glob('*.swift'):
 for number,line in enumerate(path.read_text().splitlines(),1):
  if re.search(r'\.(?:data|bytes|upload|download)\s*\(\s*(?:for|from):',line):
   assert 'DeckDiagnostics.network(' in line, (str(path),number)
  if re.search(r'\.(?:data|upload|download)Task\(with:',line):
   assert path.name=='DeckUpdateTransfer.swift' and 'trace:trace' in path.read_text(), (str(path),number)
print('PASS every current native HTTP transport call is connected to typed diagnostics')
PY
