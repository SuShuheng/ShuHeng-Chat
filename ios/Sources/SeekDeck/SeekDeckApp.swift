import SwiftUI
import UIKit

// Matches the light/dark canvas tokens in web/src/app/theme.css.
let deckCanvas = UIColor { traits in
    traits.userInterfaceStyle == .dark
        ? UIColor(red: 21.0 / 255, green: 21.0 / 255, blue: 23.0 / 255, alpha: 1)
        : .white
}

@MainActor final class DeckState: ObservableObject {
    @Published var provider: Provider {
        didSet {
            if let data = try? JSONEncoder().encode(provider) {
                UserDefaults.standard.set(data, forKey: "provider")
            }
        }
    }
    @Published var webPresentation = DeckWebPresentation.loading
    @Published var magpieJoinPage: URL?
    @Published private(set) var themePreference = UserDefaults.standard.string(forKey: "appTheme") ?? "system"
    var preferredScheme: ColorScheme? {
        switch themePreference {
        case "dark": return .dark
        case "light": return .light
        default: return nil
        }
    }

    func setThemePreference(_ preference: String) -> Bool {
        guard ["light", "dark", "system"].contains(preference) else { return false }
        if preference != themePreference {
            themePreference = preference
            UserDefaults.standard.set(preference, forKey: "appTheme")
        }
        return true
    }
    @Published private(set) var displayLocalePreference = UserDefaults.standard.string(forKey: "appDisplayLocale") ?? "auto"

    var displayLocale: String {
        if displayLocalePreference != "auto" { return displayLocalePreference }
        let language = Foundation.Locale.preferredLanguages.first ?? "en"
        let parts = language.lowercased().replacingOccurrences(of: "_", with: "-").split(separator: "-")
        guard parts.first == "zh" else { return "en-US" }
        if parts.contains("hans") { return "zh-CN" }
        return parts.contains(where: { ["hant", "tw", "hk", "mo"].contains(String($0)) }) ? "zh-TW" : "zh-CN"
    }

    func localized(_ simplified: String, _ traditional: String, _ english: String) -> String {
        switch displayLocale {
        case "zh-CN": return simplified
        case "zh-TW": return traditional
        default: return english
        }
    }

    func setDisplayLocale(_ preference: String) -> Bool {
        guard ["auto", "zh-CN", "zh-TW", "en-US"].contains(preference) else { return false }
        if preference != displayLocalePreference {
            displayLocalePreference = preference
            UserDefaults.standard.set(preference, forKey: "appDisplayLocale")
        }
        return true
    }
    weak var bridge: DeckBridge?

    init() {
        if let data = UserDefaults.standard.data(forKey: "provider"),
           let value = try? JSONDecoder().decode(Provider.self, from: data) {
            provider = value
        } else {
            provider = Provider()
        }
    }
    func providerUpdated() { bridge?.providerUpdated() }
}

@MainActor private final class DeckAppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        DeckBackgroundRefresh.shared.register()
        return true
    }
}
@main struct SeekDeckApp: App {
    @UIApplicationDelegateAdaptor(DeckAppDelegate.self) private var appDelegate
    @Environment(\.scenePhase) private var scenePhase
    @StateObject private var state = DeckState()
    var body: some Scene {
        WindowGroup {
            WebChat(state: state)
                // Web content paints the whole canvas and protects controls using CSS safe-area insets.
                // Don't ignore the keyboard safe area.
                .ignoresSafeArea(.container)
                .background(Color(uiColor: deckCanvas).ignoresSafeArea())
                .overlay {
                    switch state.webPresentation {
                    case .visible:
                        EmptyView()
                    case .loading:
                        ProgressView(state.localized("正在打开聊天界面…", "正在開啟聊天畫面…", "Opening chat…"))
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                            .background(Color(uiColor: deckCanvas).ignoresSafeArea())
                    case .resuming(let started,let finish):
                        DeckResumeOverlay(state:state,started:started,finish:finish)
                    case .unavailable:
                        ContentUnavailableView {
                            Label(state.localized("聊天界面未能加载", "無法載入聊天畫面", "Could not load chat"),
                                  systemImage: "exclamationmark.triangle")
                        } description: {
                            Text(state.localized("可以重新加载，已保存的对话不会被清除。", "可以重新載入，已儲存的對話不會被清除。",
                                                 "Reloading does not clear your saved conversations."))
                        } actions: {
                            Button(state.localized("重新加载", "重新載入", "Reload")) { state.bridge?.webRecovery.retry() }
                                .buttonStyle(.borderedProminent)
                        }
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .background(Color(uiColor: deckCanvas).ignoresSafeArea())
                    }
                }
                // Keep system indicators legible when the app theme differs from the device theme.
                .sheet(isPresented: Binding(
                    get: { state.magpieJoinPage != nil },
                    set: { if !$0 { state.magpieJoinPage = nil } }
                )) {
                    if let url = state.magpieJoinPage {
                        NavigationStack {
                            MagpieJoinBrowser(url: url)
                                .navigationTitle("Magpie Join")
                                .navigationBarTitleDisplayMode(.inline)
                                .toolbar {
                                    ToolbarItem(placement: .confirmationAction) {
                                        Button(state.localized("完成", "完成", "Done")) { state.magpieJoinPage = nil }
                                    }
                                }
                        }
                    }
                }
                .preferredColorScheme(state.preferredScheme)
                .environment(\.locale, Foundation.Locale(identifier: state.displayLocale))
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .background { DeckBackgroundRefresh.shared.schedule() }
        }
    }
}
