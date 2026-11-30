import Observation
import PounceKit
import SwiftUI

/// The server's answer to one set under the lives and nine rules.
enum NineLivesCheck: Sendable, Equatable {
    /// The answer's digit: it stays and locks.
    case right
    /// Wrong: one life gone, `lives` left. The set that leaves none brings the solution.
    case wrong(lives: Int, solution: [Int]?)
    /// Refused or lost: the session resyncs, and the board adopts the server's state.
    case refused
}

/// Where a Nine Lives board's moves go: the Daily Dish's run session (`NineLivesSessionDriver`),
/// or `NineLivesLocalDriver` for the DEBUG demo.
@MainActor
protocol NineLivesDriver: AnyObject {
    /// The first rules: a move the board already shows. The driver sends it on; it never waits.
    /// `urgent`: the move that fills the grid, so the server's answer (and the end) comes at once.
    func send(_ move: NineLivesMove, urgent: Bool)
    /// The lives rules: a set the board already shows, sent at once; the server's verdict on it.
    func check(cell: Int, digit: Int) async -> NineLivesCheck
    /// The server's hint: the cell it filled, its digit and (nine) the lives left, or nil when
    /// there is none.
    func hint() async -> (cell: Int, digit: Int, lives: Int?)?
}

/// One Nine Lives board on screen: the rules' board, the selection and the notes. Small state
/// updates only; the clash scan is a fixed 81 by 20 pass (`NineLivesRulesTests.clashesAreCheap`).
///
/// Under the lives and nine rules (docs/daily-protocol.md, "## Nine Lives") a set shows at once and waits
/// for the server: a right digit locks, a wrong one comes out of the board and shows red in its
/// cell for a moment, and costs a life. Under nine a hint costs one too. The pad (`NineLivesPad`: notes
/// and Pencil's digits) is the phone's own: never sent, never checked.
@MainActor @Observable
final class NineLivesModel {
    private(set) var board: NineLivesBoard
    private(set) var clashes: Set<Int>
    private(set) var marks = NineLivesMarks()
    /// What a number key does: plays it, notes it, or pencils it in.
    enum Mode { case play, notes, pencil }
    private(set) var mode = Mode.play
    /// A hint is on its way.
    private(set) var asking = false
    /// Bumped when "Not quite" appears, so it shakes.
    private(set) var notQuiteBump = 0
    /// Bumped on each life lost (the lives row drops a cat; the tip waits for the first).
    private(set) var livesLostBump = 0
    /// False once the run has ended (the host shows its end screen over the board).
    private(set) var playing = true

    /// The player's own notes and pencil. `marks` draws them.
    private(set) var pad = NineLivesPad()
    /// Bumped on each wrong number, with the words for VoiceOver (it leaves the cell by itself).
    private(set) var missWords: String?

    @ObservationIgnored private weak var driver: (any NineLivesDriver)?
    @ObservationIgnored private var placements = 0
    /// Sets waiting for the server's verdict, by cell (lives rules).
    @ObservationIgnored private var pending: [Int: Int] = [:]
    /// The run's pad on this device changed (nil: the run is over, forget it).
    @ObservationIgnored private let keep: (NineLivesPad?) -> Void
    /// Each cell's latest wrong number, so an older one's time never takes a newer one off.
    @ObservationIgnored private var misses: [Int: Int] = [:]
    @ObservationIgnored private var missCount = 0

    /// How long a wrong number shows before it leaves. Not paced: it is reading time.
    static let missShown = Duration.milliseconds(1500)

    /// `pad`: what this device kept for the run. `keep` hears every change to it.
    init(board: NineLivesBoard, driver: any NineLivesDriver, pad: NineLivesPad? = nil, keep: @escaping (NineLivesPad?) -> Void = { _ in }) {
        self.board = board
        self.driver = driver
        self.keep = keep
        clashes = board.playsLives ? [] : Set(board.clashes)
        marks.notes = Array(repeating: [], count: NineLivesBoard.cellCount)
        marks.solved = board.looksSolved
        marks.solution = board.solution
        marks.selected = board.isOutOfLives ? nil : (0..<NineLivesBoard.cellCount).first { board.cells[$0] == 0 }
        if board.isOutOfLives { playing = false }
        if live, let pad {
            self.pad = pad.kept(on: board)
            drawPad()
        }
    }

    var notesOn: Bool { mode == .notes }
    var pencilOn: Bool { mode == .pencil }
    /// Pencil is for runs whose numbers are checked: the first rules' cells can be changed anyway.
    var hasPencil: Bool { lives }
    var anyPencil: Bool { !pad.pencil.isEmpty }
    /// The server already called `digit` wrong in the selected cell: its key is dimmed, never sent again.
    func wasTried(_ digit: Int) -> Bool {
        guard mode == .play, let cell = marks.selected, lives, board.cells[cell] == 0 else { return false }
        return board.costALife(cell, digit)
    }

    var lives: Bool { board.playsLives }
    var livesLeft: Int { board.lives }
    /// Lives the run began with: the heads its row draws.
    var livesCount: Int { board.rules.lifeCount }
    /// The nine rules: a hint costs a life.
    var hintCostsLife: Bool { board.hintCostsLife }
    var hintsLeft: Int { board.hintsLeft }
    var outOfLives: Bool { board.isOutOfLives }
    var isSolved: Bool { board.looksSolved && pending.isEmpty }
    /// Taking input: the run is on, the grid isn't solved and lives are left.
    var live: Bool { playing && !isSolved && !board.isOutOfLives }
    /// The first rules: full, with a clash. With one solution, that's exactly "full and wrong".
    var notQuite: Bool { !lives && board.isFull && !clashes.isEmpty }
    /// The Hint button works: the run is on, and a hint is left (nine: it isn't the last life).
    var canHint: Bool { live && !asking && board.hintsAvailable }
    var selected: Int? { marks.selected }

    /// How many cells hold `digit`.
    func count(of digit: Int) -> Int { board.count(of: digit) }

    /// All nine of `digit` are placed and none clashes: its key rests. A clashing one keeps the
    /// key awake, or a mistake could lock out the right cell.
    func isDone(_ digit: Int) -> Bool {
        board.count(of: digit) >= 9 && !clashes.contains { board.cells[$0] == digit }
    }

    func tap(_ cell: Int) {
        guard live else { return }
        marks.selected = cell
    }

    func toggleNotes() { turn(.notes) }
    func togglePencil() { if hasPencil { turn(.pencil) } }

    /// Notes and Pencil: one at a time, and the same again turns it off.
    private func turn(_ to: Mode) {
        guard live else { return }
        mode = mode == to ? .play : to
        marks.pencilling = pencilOn
    }

    /// Clear: every pencilled digit goes, with a fade.
    func clearPencil(animated: Bool = true) {
        guard live, anyPencil else { return }
        pad.clearPencil()
        withAnimation(animated ? .easeOut(duration: 0.2).paced : nil) { drawPad() }
        keep(pad)
    }

    /// `marks` draws the pad.
    private func drawPad() {
        marks.notes = (0..<NineLivesBoard.cellCount).map { pad.notes($0) }
        marks.pencil = pad.pencil
    }

    private func change(_ edit: (inout NineLivesPad) -> Void) {
        var next = pad
        edit(&next)
        guard next != pad else { return }
        pad = next
        drawPad()
        if live { keep(pad) }
    }

    /// The run is over: the pencil goes, and the pad with it.
    private func closePad() {
        mode = .play
        marks.pencilling = false
        pad.clearPencil()
        marks.pencil = [:]
        keep(nil)
    }

    /// The run has ended: no more input. Out of lives, the solution shows once it is here.
    func end() {
        playing = false
        marks.selected = nil
        closePad()
    }

    /// A number pressed: a pencilled digit or a note in those modes, else the cell's digit.
    func press(_ digit: Int) {
        guard let cell = marks.selected, live, !board.isLocked(cell) else { return }
        if mode != .play {
            guard board.cells[cell] == 0 else { return }
            marks.wrong[cell] = nil
            if pencilOn { change { $0.write(digit, in: cell) } } else { change { $0.note(digit, in: cell) } }
            return
        }
        if lives {
            set(cell, digit)
        } else if board.cells[cell] == digit {
            play(.clear(cell: cell))
        } else {
            play(.set(cell: cell, digit: digit))
        }
    }

    /// The first rules' Erase: the cell's digit, or its notes. Checked numbers lock, so there is
    /// nothing to erase under lives.
    func erase() {
        guard let cell = marks.selected, live, !lives, !board.isLocked(cell) else { return }
        if board.cells[cell] != 0 { play(.clear(cell: cell)) } else { change { $0.clearNotes(cell) } }
    }

    func hint() async {
        guard canHint, let driver else { return }
        asking = true
        defer { asking = false }
        guard let reveal = await driver.hint() else { return }
        let before = board.lives
        board.applyReveal(cell: reveal.cell, digit: reveal.digit, lives: reveal.lives)
        // The same cue as a miss: a head goes, and the row shakes.
        if board.lives < before { livesLostBump += 1 }
        marks.wrong[reveal.cell] = nil
        marks.selected = reveal.cell
        afterPlacing(reveal.cell, digit: reveal.digit)
    }

    /// The server's own board (it refused something): it wins, and what was drawn since goes. A
    /// wrong number shown in a cell that is still empty stays: the server never held it anyway.
    func adopt(_ state: NineLivesState) {
        board = NineLivesBoard(puzzle: NineLivesPuzzle(givens: board.givens), state: state)
        pending = [:]
        marks.pending = []
        clashes = lives ? [] : Set(board.clashes)
        marks.wrong = marks.wrong.filter { board.cells[$0.key] == 0 }
        marks.solved = board.looksSolved
        pad = pad.kept(on: board)
        drawPad()
        if !hasPencil, pencilOn {
            mode = .play
            marks.pencilling = false
        }
        if live { keep(pad) }
        if let solution = board.solution { showSolution(solution) }
        if let s = marks.selected, board.isLocked(s) { marks.selected = nil }
    }

    // MARK: the lives rules

    private func set(_ cell: Int, _ digit: Int) {
        // Already wrong there: never sent again (it would cost another life). Its key is dimmed.
        guard !board.costALife(cell, digit) else { return }
        guard board.apply(.set(cell: cell, digit: digit)) == nil else { return }
        marks.wrong[cell] = nil
        change { $0.played(cell) }
        pending[cell] = digit
        marks.pending.insert(cell)
        placements += 1
        marks.placed = (cell, placements)
        guard let driver else { return }
        Task {
            let verdict = await driver.check(cell: cell, digit: digit)
            settle(cell, digit, verdict)
        }
    }

    /// The server's verdict on a set. It may come after the run's end (the last life's
    /// wrong number ends it), so it never waits on `live`.
    private func settle(_ cell: Int, _ digit: Int, _ verdict: NineLivesCheck) {
        guard pending[cell] == digit else { return }
        pending[cell] = nil
        marks.pending.remove(cell)
        switch verdict {
        case .right:
            // It locks: from checking to yours, with a pop.
            placements += 1
            marks.placed = (cell, placements)
            afterRight(cell, digit: digit)
        case .wrong(let left, let solution):
            board.applyWrong(cell: cell, digit: digit, lives: left)
            if board.cells[cell] == 0 { showMiss(cell, digit) }
            marks.wrongBump += 1
            marks.wrongCell = cell
            livesLostBump += 1
            missWords =
                board.lives == 1
                ? String(localized: "\(digit), wrong. 1 life left", comment: "VoiceOver: a wrong number in Nine Lives, one life left")
                : String(localized: "\(digit), wrong. \(board.lives) lives left", comment: "VoiceOver: a wrong number in Nine Lives, e.g. 5, wrong. 8 lives left")
            if let solution { board.applySolution(solution) }
            if board.isOutOfLives {
                marks.selected = nil
                closePad()
                if let solution = board.solution { showSolution(solution) }
            }
        case .refused:
            // The resync that follows brings the server's board.
            board.takeBack(cell: cell)
        }
    }

    /// A wrong number shows red a moment, then leaves by itself: nothing needs erasing.
    private func showMiss(_ cell: Int, _ digit: Int) {
        missCount += 1
        let mine = missCount
        misses[cell] = mine
        marks.wrong[cell] = digit
        Task { [weak self] in
            try? await Task.sleep(for: Self.missShown)
            guard let self, misses[cell] == mine, marks.wrong[cell] != nil else { return }
            withAnimation(UIAccessibility.isReduceMotionEnabled ? nil : .easeOut(duration: 0.25)) { self.marks.wrong[cell] = nil }
        }
    }

    #if DEBUG
    /// The demo's wrong number, which stays for its picture.
    func demoMiss(_ cell: Int, _ digit: Int) { marks.wrong[cell] = digit }
    #endif

    private func afterRight(_ cell: Int, digit: Int) {
        change { $0.settled(cell, digit: digit) }
        if isSolved {
            marks.solved = true
            marks.selected = nil
            closePad()
        }
    }

    /// Out of lives: the rest of the grid fills in, softly, from the server's solution.
    private func showSolution(_ solution: [Int]) {
        guard marks.solution == nil else { return }
        marks.wrong = [:]
        marks.solution = solution
    }

    // MARK: the first rules

    private func play(_ move: NineLivesMove) {
        guard board.apply(move) == nil else { return }
        driver?.send(move, urgent: board.looksSolved)
        if case .set(let cell, let digit) = move {
            afterPlacing(cell, digit: digit)
        } else {
            refresh()
        }
    }

    private func afterPlacing(_ cell: Int, digit: Int) {
        // A placed digit can't be a note anywhere it would clash.
        change { $0.settled(cell, digit: digit) }
        placements += 1
        marks.placed = (cell, placements)
        let before = clashes
        refresh()
        if clashes.contains(cell) && !before.contains(cell) { marks.clashBump += 1 }
    }

    private func refresh() {
        let wasNotQuite = notQuite
        // Under lives the board holds only right digits (and sets on their way): no clashes.
        clashes = lives ? [] : Set(board.clashes)
        if notQuite && !wasNotQuite { notQuiteBump += 1 }
        if isSolved {
            marks.solved = true
            marks.selected = nil
            closePad()
        }
    }
}
