import Foundation

/// What a player has on their own pad in a Nine Lives run: notes, and the digits they pencilled in
/// to test an idea (spec, "Nine Lives: pencil"). The phone's own: never sent, never checked, never
/// part of the board. Cells are 0...80.
public struct NineLivesPad: Sendable, Equatable {
    /// Notes by cell; a cell without any isn't there.
    public private(set) var notes: [Int: Set<Int>]
    /// The pencilled digit by cell. It hides the cell's notes; they come back when it goes.
    public private(set) var pencil: [Int: Int]

    public init(notes: [Int: Set<Int>] = [:], pencil: [Int: Int] = [:]) {
        self.notes = notes.filter { !$0.value.isEmpty }
        self.pencil = pencil
    }

    public var isEmpty: Bool { notes.isEmpty && pencil.isEmpty }
    public func notes(_ cell: Int) -> Set<Int> { notes[cell] ?? [] }

    /// A note goes in or comes out. Under a pencilled digit notes are out of sight: they wait.
    public mutating func note(_ digit: Int, in cell: Int) {
        guard pencil[cell] == nil else { return }
        var set = notes(cell)
        if set.remove(digit) == nil { set.insert(digit) }
        notes[cell] = set.isEmpty ? nil : set
    }

    public mutating func clearNotes(_ cell: Int) { notes[cell] = nil }

    /// A digit pencilled in; the same one again comes out.
    public mutating func write(_ digit: Int, in cell: Int) {
        pencil[cell] = pencil[cell] == digit ? nil : digit
    }

    /// A number was played in the cell: it takes the pencil's place. Its notes wait for the answer.
    public mutating func played(_ cell: Int) { pencil[cell] = nil }

    /// The cell is answered (a right number, or a hint): nothing is left on it, and the digit isn't
    /// a note anywhere it would clash.
    public mutating func settled(_ cell: Int, digit: Int) {
        pencil[cell] = nil
        notes[cell] = nil
        for p in NineLivesBoard.peers(of: cell) where notes[p]?.contains(digit) == true {
            notes[p]?.remove(digit)
            if notes[p]?.isEmpty == true { notes[p] = nil }
        }
    }

    /// Clear: every pencilled digit goes.
    public mutating func clearPencil() { pencil = [:] }

    /// Only what is in cells `board` still has open; no pencil on the first rules.
    public func kept(on board: NineLivesBoard) -> NineLivesPad {
        func open(_ i: Int) -> Bool { board.cells.indices.contains(i) && board.cells[i] == 0 }
        return NineLivesPad(
            notes: notes.filter { open($0.key) }, pencil: board.playsLives ? pencil.filter { open($0.key) } : [:])
    }
}

extension NineLivesPad: Codable {
    private enum Key: String, CodingKey { case notes, pencil }

    /// Odd entries drop themselves.
    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: Key.self)
        let cells = 0..<NineLivesBoard.cellCount
        let notes = (try? c.decodeIfPresent([Int: Set<Int>].self, forKey: .notes)) ?? nil
        let pencil = (try? c.decodeIfPresent([Int: Int].self, forKey: .pencil)) ?? nil
        self.init(
            notes: (notes ?? [:]).filter { cells.contains($0.key) }.mapValues { $0.filter { (1...9).contains($0) } },
            pencil: (pencil ?? [:]).filter { cells.contains($0.key) && (1...9).contains($0.value) })
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: Key.self)
        try c.encode(notes, forKey: .notes)
        try c.encode(pencil, forKey: .pencil)
    }
}

/// The pads of the last few runs on this device, by run: leaving a puzzle and coming back keeps
/// them. In memory, written behind (`JSONFile`). Callers use it from one actor (the app's main).
public final class NineLivesPadStore {
    public struct Entry: Codable, Sendable, Equatable {
        public let run: String
        public let pad: NineLivesPad
    }

    static let most = 8

    private let file: JSONFile<[Entry]>
    private var entries: [Entry]

    /// `loaded` is what `file.read()` returned, read off the main actor at launch.
    public init(file: JSONFile<[Entry]>, loaded: [Entry]?) {
        self.file = file
        entries = loaded ?? []
    }

    public static func file(directory: URL) -> JSONFile<[Entry]> {
        JSONFile(url: directory.appendingPathComponent("nine-lives-pads.json"), coding: .sorted)
    }

    public func pad(run: String) -> NineLivesPad? { entries.first { $0.run == run }?.pad }

    /// Keeps `pad` for `run`; nil, or an empty one, forgets it.
    public func keep(_ pad: NineLivesPad?, run: String) {
        var next = entries.filter { $0.run != run }
        if let pad, !pad.isEmpty { next.append(Entry(run: run, pad: pad)) }
        next = Array(next.suffix(Self.most))
        guard next != entries else { return }
        entries = next
        file.save(next)
    }

    /// Waits for every save so far to reach the disk.
    public nonisolated(nonsending) func flush() async { await file.flush() }
}
