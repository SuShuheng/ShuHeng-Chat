import SwiftUI
import UIKit

/// Native UI survives a blank/rebuilding WebKit renderer and uses no network.
struct DeckResumeOverlay: View {
    @ObservedObject var state: DeckState
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize
    let started: Date
    let finish: Date?

    private var captions: [String] {
        [
            state.localized("正在回到页面~", "正在回到頁面～", "Heading back to chat…"),
            state.localized("正在穿梭时间！", "正在穿梭時間！", "Traveling through time!"),
            state.localized("正在找回对话…", "正在找回對話…", "Gathering your chats…"),
            state.localized("正在点亮页面！", "正在點亮頁面！", "Lighting up the page!"),
        ]
    }

    private static let artwork: [UIImage?] = (0..<DeckResumeSequence.count).map { i in
        guard let url = Bundle.module.url(forResource: "resume-\(i + 1)", withExtension: "png",
                                          subdirectory: "ResumeStickers") else { return nil }
        return UIImage(contentsOfFile: url.path)
    }

    var body: some View {
        GeometryReader { box in
            let side = min(148, max(54, min(box.size.height * 0.43, box.size.width * 0.38)))
            let words = captions
            TimelineView(.animation(minimumInterval: reduceMotion ? 0.25 : 1.0 / 24.0)) { tick in
                // If the final UI publication is delayed by a frame, freeze at
                // the end of the last sticker instead of flashing a new one.
                let time=finish.map {min(tick.date,$0.addingTimeInterval(-0.001))} ?? tick.date
                let frame = DeckResumeSequence.frame(elapsed: time.timeIntervalSince(started))
                VStack(spacing: 15) {
                    Group {
                        if let sticker = Self.artwork[frame.sticker] {
                            Image(uiImage: sticker)
                                .resizable()
                                .scaledToFit()
                        } else {
                            Image(systemName: ["arrow.turn.up.left", "hourglass", "bubble.left.and.bubble.right", "sparkles"][frame.sticker])
                                .resizable()
                                .scaledToFit()
                                .foregroundStyle(Color.accentColor)
                                .padding(side * 0.21)
                        }
                    }
                    .frame(width: side, height: side)
                    .rotationEffect(.degrees(frame.tilt(reduceMotion: reduceMotion)))
                    .accessibilityHidden(true)

                    ZStack {
                        // Keeps the baseline and height fixed as characters type in.
                        Text(words[frame.sticker]).hidden()
                        Text(frame.text(words[frame.sticker], reduceMotion: reduceMotion))
                    }
                    .font(.system(.subheadline, design: .rounded, weight: .semibold))
                    .foregroundStyle(.secondary)
                    .lineLimit(typeSize.isAccessibilitySize ? 2 : 1)
                    .minimumScaleFactor(0.72)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 18)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .background(Color(uiColor: deckCanvas).ignoresSafeArea())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(state.localized("正在恢复聊天页面", "正在恢復聊天頁面", "Restoring the chat page"))
    }
}
