// swift-tools-version: 6.2
import PackageDescription

let package = Package(
    name: "Motif",
    platforms: [.macOS(.v26)],
    targets: [
        .target(name: "MotifKit"),
        .executableTarget(name: "Motif", dependencies: ["MotifKit"]),
        .testTarget(name: "MotifKitTests", dependencies: ["MotifKit"]),
    ]
)
