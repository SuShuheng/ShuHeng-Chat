#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
tmp="$(mktemp -d -t shuheng-chat-continuity.XXXXXXXX)"
# Every file created below is under the verified mktemp directory.
trap 'if [[ "$tmp" == /tmp/shuheng-chat-continuity.* ]]; then rm -rf -- "$tmp"; fi' EXIT
# Run the actual log implementation on Linux. Work scheduling is stubbed by
# the fixture; iOS protection and scheduling still require a real device.
sed '/^import UIKit$/d' ios/Sources/SeekDeck/DeckChatContinuity.swift > "$tmp/Replay.swift"
swiftc -swift-version 6 "$tmp/Replay.swift" ios/Sources/SeekDeck/DeckDiagnostics.swift ios/Sources/SeekDeck/DeckDurableChat.swift scripts/test-chat-continuity.swift -o "$tmp/test"
"$tmp/test" "$tmp"
