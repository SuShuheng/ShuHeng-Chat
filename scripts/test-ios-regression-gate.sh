#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
qa="$(mktemp -d)"
trap 'if [[ -n "$qa" && -d "$qa" ]]; then rm -rf -- "$qa"; fi' EXIT
swiftc ios/Sources/SeekDeck/DeckUpdateCatalog.swift scripts/test-app-update-catalog.swift -o "$qa/catalog"
"$qa/catalog"
swiftc ios/Sources/SeekDeck/DeckBudgetPayload.swift ios/Sources/SeekDeck/DeckMagpieBillingPayload.swift scripts/test-magpie-billing.swift -o "$qa/billing"
"$qa/billing"
bash scripts/test-chat-continuity.sh
bash scripts/test-image-journal.sh
