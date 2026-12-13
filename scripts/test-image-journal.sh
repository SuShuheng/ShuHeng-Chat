#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
tmp="$(mktemp -d -t shuheng-image-journal.XXXXXXXX)"
trap 'rm -f -- "$tmp/test-image-journal"; rmdir -- "$tmp"' EXIT
swiftc ios/Sources/SeekDeck/DeckImageJournal.swift ios/Sources/SeekDeck/DeckMagpieImageWire.swift scripts/test-image-journal.swift -o "$tmp/test-image-journal"
"$tmp/test-image-journal"
