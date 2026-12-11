// swift-tools-version: 5.9
import PackageDescription
let package = Package(
    name: "SeekDeck",
    platforms: [.iOS(.v17)],
    products: [.library(name: "SeekDeck", targets: ["SeekDeck"])],
    targets: [.target(name: "SeekDeck", resources: [.copy("Web"), .copy("ResumeStickers")])]
)
