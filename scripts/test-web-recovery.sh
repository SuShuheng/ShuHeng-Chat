#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
tmp="$(mktemp -d -t shuheng-web-recovery.XXXXXXXX)"
trap 'rm -f -- "$tmp/web-recovery"; rmdir -- "$tmp"' EXIT
swiftc ios/Sources/SeekDeck/DeckWebRecoveryPolicy.swift ios/Sources/SeekDeck/DeckResumeSequence.swift scripts/test-web-recovery.swift -o "$tmp/web-recovery"
"$tmp/web-recovery"
