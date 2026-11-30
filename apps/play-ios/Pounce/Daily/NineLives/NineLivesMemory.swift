import PounceKit
import SwiftUI

/// This device's Nine Lives pads (notes and pencil by run), in memory from launch on (`LaunchData`),
/// as the tile game's `TilesMemory`.
@MainActor
enum NineLivesMemory {
    static private(set) var pads = NineLivesPadStore(file: NineLivesPadStore.file(directory: directory), loaded: nil)

    /// Where the file lives: Application Support, or a per-run folder for demos and UI tests.
    nonisolated static var directory: URL {
        #if DEBUG
        let args = CommandLine.arguments
        if args.contains("-uitest-reset") || args.contains("-demo") || args.contains("-nine-lives-demo") {
            return URL.temporaryDirectory.appendingPathComponent("nine-lives-\(ProcessInfo.processInfo.processIdentifier)")
        }
        #endif
        return URL.applicationSupportDirectory.appendingPathComponent("Pounce", isDirectory: true)
    }

    /// The launch's read of the file.
    static func opened(_ loaded: Loaded<[NineLivesPadStore.Entry]>) {
        pads = NineLivesPadStore(file: loaded.file, loaded: loaded.value)
    }
}
