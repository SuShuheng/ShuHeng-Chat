#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
tmp="$(mktemp -d -t shuheng-budget.XXXXXXXX)"
trap 'rm -f -- "$tmp/provider-budget"; rmdir -- "$tmp"' EXIT
swiftc ios/Sources/SeekDeck/DeckBudgetPayload.swift scripts/test-provider-budget.swift -o "$tmp/provider-budget"
"$tmp/provider-budget"
