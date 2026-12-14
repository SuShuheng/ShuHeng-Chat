#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
tmp="$(mktemp -d -t shuheng-chat-preflight.XXXXXXXX)"
trap 'if [[ "$tmp" == /tmp/shuheng-chat-preflight.* ]]; then rm -f -- "$tmp/test"; rmdir -- "$tmp"; fi' EXIT
swiftc -swift-version 5 ios/Sources/SeekDeck/DeckChatPreflight.swift scripts/test-chat-preflight.swift -o "$tmp/test"
"$tmp/test"
