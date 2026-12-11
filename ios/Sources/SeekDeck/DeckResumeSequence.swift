import Foundation

/// The words and the matching sticker advance as one frame (never two timers).
struct DeckResumeSequence {
    static let duration: TimeInterval = 1.6
    static let count = 4
    /// Finish the sticker visible when the page became ready, never start the next one.
    static func remainingInSticker(elapsed: TimeInterval) -> TimeInterval {
        let remainder=max(0,elapsed).truncatingRemainder(dividingBy:duration)
        return duration-remainder
    }

    struct Frame: Equatable {
        let sticker: Int
        let elapsed: TimeInterval

        func text(_ words: String, reduceMotion: Bool) -> String {
            guard !reduceMotion, !words.isEmpty else { return words }
            // Gives longer English copy time to finish and stay readable too.
            let typed = 1 + Int((elapsed / 0.75) * Double(max(0, words.count - 1)))
            return String(words.prefix(min(words.count, typed)))
        }

        func tilt(reduceMotion: Bool) -> Double {
            reduceMotion ? 0 : sin(elapsed * .pi * 2 / DeckResumeSequence.duration) * 4
        }
    }

    static func frame(elapsed: TimeInterval) -> Frame {
        let time = max(0, elapsed)
        let step = Int(time / duration)
        return Frame(sticker: step % count, elapsed: time.truncatingRemainder(dividingBy: duration))
    }
}
