#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
tmp="$(mktemp -d)"
trap 'rm -f -- "$tmp/check"; rmdir -- "$tmp"' EXIT
swiftc -swift-version 5 ios/Sources/SeekDeck/DeckUpdate{Catalog,Transfer}.swift ios/Sources/SeekDeck/DeckDiagnostics.swift \
    scripts/test-app-update-transfer.swift -o "$tmp/check"
"$tmp/check" "$@"
