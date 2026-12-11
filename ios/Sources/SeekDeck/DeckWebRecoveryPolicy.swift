import Foundation

// Keeps repeated renderer crashes from turning into a reload loop. Successful
// paints do not reset this rolling limit because a renderer may briefly paint
// before repeatedly crashing.
struct DeckWebRecoveryPolicy {
    static let probeWaits: [UInt64] = [180, 1_370, 1_400, 2_200, 3_300]
    static let probeTimeout: UInt64 = 1_600
    static let resumeProbeWaits: [UInt64] = [75, 110, 150, 190, 230, 260, 300, 340, 380, 420, 460, 500]
    static let resumeWatchBudget:TimeInterval = 4.25
    static let resumeProbeTimeout: UInt64 = 400
    static let resumeSnapshotTimeout: UInt64 = 250

    enum Paint: Equatable { case visible, flat, unavailable }

    static func resumePaintReady(dom: Bool, paint: Paint, sawBlank: Bool) -> Bool {
        guard dom else { return false }
        // A timeout is not grounds to cover a healthy-looking page, but
        // cannot clear the overlay after a positive sample of a blank frame.
        return paint == .visible || (paint == .unavailable && !sawBlank)
    }
    static let heartbeatSeconds = 15

    static func canProbe(sceneActive: Bool, windowSceneActive: Bool?, appActive: Bool) -> Bool {
        // The attached window is a better source of truth than the guest's
        // possibly stale SwiftUI environment. Fall back for legacy host windows.
        windowSceneActive ?? (appActive || sceneActive)
    }

    static func looksUnpainted(_ rgba: [UInt8]) -> Bool {
        guard rgba.count >= 16, rgba.count % 4 == 0 else { return false }
        // The sampler emits premultiplied RGBA (transparent pixels are zero).
        // Limit the heuristic to essentially flat frames, not low contrast text.
        for i in stride(from: 4, to: rgba.count, by: 4) {
            for channel in 0..<4 where abs(Int(rgba[i + channel]) - Int(rgba[channel])) > 1 { return false }
        }
        return true
    }
    enum ProbeOutcome: Equatable { case keepDocument, probeAgain, recover }

    static func assessProbe(ready: Bool, count: Int, maxCount: Int = probeWaits.count) -> ProbeOutcome {
        if ready { return .keepDocument }
        return count < maxCount ? .probeAgain : .recover
    }

    private static let budgetWindow: TimeInterval = 60
    private static let automaticLimit = 2
    private var automaticStarts: [TimeInterval] = []

    mutating func allowAutomaticReload(at uptime: TimeInterval) -> Bool {
        automaticStarts.removeAll { uptime - $0 >= Self.budgetWindow }
        guard automaticStarts.count < Self.automaticLimit else { return false }
        automaticStarts.append(uptime)
        return true
    }
}
