import Foundation

@main struct TestWebRecovery {
    static func main() {
        typealias Policy = DeckWebRecoveryPolicy
        let length = Policy.probeWaits.count
        precondition(length >= 3 && length <= 6)
        precondition(Policy.assessProbe(ready: true, count: 1) == .keepDocument)
        precondition(Policy.assessProbe(ready: false, count: 1) == .probeAgain)
        precondition(Policy.assessProbe(ready: true, count: length) == .keepDocument)
        precondition(Policy.assessProbe(ready: false, count: length - 1) == .probeAgain)
        precondition(Policy.assessProbe(ready: false, count: length) == .recover)
        precondition(Policy.probeWaits.reduce(0, +) + UInt64(length) * Policy.probeTimeout < 20_000)

        let fast=Policy.resumeProbeWaits
        precondition(fast.prefix(4).reduce(0,+)<1_000)
        precondition(Policy.resumeProbeTimeout<=400&&Policy.resumeSnapshotTimeout<=250)
        precondition(Policy.resumeWatchBudget < 5)
        precondition(abs(DeckResumeSequence.remainingInSticker(elapsed:0.7)-0.9)<0.001)
        precondition(abs(DeckResumeSequence.remainingInSticker(elapsed:1.55)-0.05)<0.001)
        precondition(abs(DeckResumeSequence.remainingInSticker(elapsed:3.25)-1.55)<0.001)
        precondition(Policy.resumePaintReady(dom:true,paint:.visible,sawBlank:true))
        precondition(Policy.resumePaintReady(dom:true,paint:.unavailable,sawBlank:false))
        precondition(!Policy.resumePaintReady(dom:true,paint:.unavailable,sawBlank:true))
        precondition(!Policy.resumePaintReady(dom:true,paint:.flat,sawBlank:false))
        precondition(!Policy.resumePaintReady(dom:false,paint:.visible,sawBlank:false))
        precondition(Policy.assessProbe(ready:false,count:fast.count-1,maxCount:fast.count) == .probeAgain)
        precondition(Policy.assessProbe(ready:false,count:fast.count,maxCount:fast.count) == .recover)

        precondition(Policy.canProbe(sceneActive: false, windowSceneActive: true, appActive: false))
        precondition(!Policy.canProbe(sceneActive: true, windowSceneActive: false, appActive: true))
        precondition(Policy.canProbe(sceneActive: false, windowSceneActive: nil, appActive: true))
        precondition(!Policy.canProbe(sceneActive: false, windowSceneActive: nil, appActive: false))
        let white = Array(repeating: UInt8(255), count: 20 * 20 * 4)
        let dark = Array(repeating: [21, 21, 23, 255] as [UInt8], count: 400).flatMap { $0 }
        precondition(Policy.looksUnpainted(white) && Policy.looksUnpainted(dark))
        precondition(Policy.looksUnpainted(Array(repeating: 0, count: 20 * 20 * 4)))
        var visible = white
        visible[128] = 253
        precondition(!Policy.looksUnpainted(visible))
        precondition(!Policy.looksUnpainted([]))

        var policy = Policy()
        precondition(policy.allowAutomaticReload(at: 10))
        precondition(policy.allowAutomaticReload(at: 11))
        precondition(!policy.allowAutomaticReload(at: 12))
        precondition(!policy.allowAutomaticReload(at: 69.9))
        precondition(policy.allowAutomaticReload(at: 70))
        precondition(!policy.allowAutomaticReload(at: 70.9))
        precondition(policy.allowAutomaticReload(at: 71))
        let phrase = "正在回到页面~"
        precondition(DeckResumeSequence.frame(elapsed: -0.2).sticker == 0)
        precondition(DeckResumeSequence.frame(elapsed: 0).text(phrase, reduceMotion: false) == "正")
        precondition(DeckResumeSequence.frame(elapsed: 0.8).text(phrase, reduceMotion: false) == phrase)
        precondition(DeckResumeSequence.frame(elapsed: 0.4).text(phrase, reduceMotion: true) == phrase)
        precondition(DeckResumeSequence.frame(elapsed: 0.4).tilt(reduceMotion: true) == 0)
        precondition(DeckResumeSequence.frame(elapsed: 0.4).tilt(reduceMotion: false) > 3.9)
        precondition(DeckResumeSequence.frame(elapsed: 1.2).tilt(reduceMotion: false) < -3.9)
        precondition([0.0, 1.7, 3.3, 5.0, 6.5].map { DeckResumeSequence.frame(elapsed: $0).sticker } == [0, 1, 2, 3, 0])
        print("PASS foreground keeps healthy content, blank detection is bounded, repeated crashes rate-limited")
    }
}
