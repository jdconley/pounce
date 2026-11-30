import Foundation
import Testing
@testable import PounceKit

/// Nine Lives' pad: notes and pencil, the phone's own (spec, "Nine Lives: pencil", JD 2026-11-30).
@Suite struct NineLivesPadTests {
    private func board(_ rules: NineLivesRules = .nine) -> NineLivesBoard {
        var givens = [Int](repeating: 0, count: 81)
        givens[0] = 5
        return NineLivesBoard(givens: givens, rules: rules)
    }

    @Test func pencilWritesReplacesAndComesOut() {
        var pad = NineLivesPad()
        pad.write(4, in: 10)
        #expect(pad.pencil == [10: 4])
        pad.write(6, in: 10)
        #expect(pad.pencil == [10: 6])
        pad.write(6, in: 10)
        #expect(pad.isEmpty)
    }

    @Test func notesHideUnderAPencilledDigitAndComeBack() {
        var pad = NineLivesPad()
        pad.note(2, in: 10)
        pad.note(8, in: 10)
        pad.write(4, in: 10)
        // Out of sight: they can't change until the pencil goes.
        pad.note(3, in: 10)
        #expect(pad.notes(10) == [2, 8])
        pad.write(4, in: 10)
        pad.note(3, in: 10)
        pad.note(2, in: 10)
        #expect(pad.notes(10) == [3, 8] && pad.pencil.isEmpty)
    }

    @Test func clearTakesEveryPencilledDigitAndNoNote() {
        var pad = NineLivesPad()
        pad.write(1, in: 10)
        pad.write(2, in: 20)
        pad.note(3, in: 30)
        pad.clearPencil()
        #expect(pad.pencil.isEmpty && pad.notes(30) == [3])
    }

    @Test func aNumberPlayedTakesThePencilsPlaceAndAnAnswerSettlesTheNotes() {
        var pad = NineLivesPad()
        pad.note(7, in: 1)
        pad.note(7, in: 2)
        pad.note(4, in: 2)
        pad.write(7, in: 1)
        pad.write(3, in: 2)
        pad.played(1)
        // On its way: the notes wait, so a wrong number settles none.
        #expect(pad.pencil == [2: 3] && pad.notes(1) == [7] && pad.notes(2) == [4, 7])
        pad.settled(1, digit: 7)
        #expect(pad.notes(1).isEmpty && pad.notes(2) == [4])
        // Pencilled digits are ideas: an answer elsewhere never takes them.
        #expect(pad.pencil == [2: 3])
        pad.settled(2, digit: 9)
        #expect(pad.isEmpty)
    }

    /// The pencil is no part of the board: nothing it does is a move, a cell, progress or a clash.
    @Test func theBoardNeverSeesThePencil() {
        let board = board()
        var pad = NineLivesPad()
        for i in 1..<81 { pad.write(5, in: i) }
        #expect(board.progress == 0 && board.clashes.isEmpty && !board.looksSolved && board.lives == 9)
        #expect(pad.kept(on: board).pencil.count == 80)
    }

    @Test func aResumeKeepsWhatIsInOpenCells() {
        var board = board()
        var pad = NineLivesPad()
        pad.write(4, in: 10)
        pad.write(6, in: 11)
        pad.note(2, in: 12)
        pad.note(3, in: 11)
        #expect(board.apply(.set(cell: 11, digit: 6)) == nil)
        let kept = pad.kept(on: board)
        #expect(kept.pencil == [10: 4] && kept.notes == [12: [2]])
        // An older app took the run back to the first rules: no pencil there.
        #expect(pad.kept(on: self.board(.first)).pencil.isEmpty)
    }

    @Test func codesLeniently() throws {
        var pad = NineLivesPad()
        pad.note(2, in: 10)
        pad.write(4, in: 11)
        #expect(try JSONDecoder().decode(NineLivesPad.self, from: JSONEncoder().encode(pad)) == pad)
        let odd = try JSONDecoder().decode(NineLivesPad.self, from: Data(#"{"notes":{"99":[1],"3":[0,4]},"pencil":{"5":12,"6":7}}"#.utf8))
        #expect(odd.notes == [3: [4]] && odd.pencil == [6: 7])
        #expect(try JSONDecoder().decode(NineLivesPad.self, from: Data(#"{"notes":"x"}"#.utf8)).isEmpty)
    }

    @Test func theStoreKeepsTheLastRunsAndForgetsEndedOnes() async {
        let directory = URL.temporaryDirectory.appendingPathComponent("pads-\(UUID().uuidString)")
        let file = NineLivesPadStore.file(directory: directory)
        let store = NineLivesPadStore(file: file, loaded: nil)
        var pad = NineLivesPad()
        pad.write(4, in: 10)
        for k in 0..<20 { store.keep(pad, run: "r\(k)") }
        #expect(store.pad(run: "r0") == nil && store.pad(run: "r19") == pad)
        await store.flush()
        let again = NineLivesPadStore(file: file, loaded: await file.read())
        #expect(again.pad(run: "r19") == pad)
        again.keep(nil, run: "r19")
        #expect(again.pad(run: "r19") == nil && again.pad(run: "r18") == pad)
        again.keep(NineLivesPad(), run: "r18")
        #expect(again.pad(run: "r18") == nil)
    }
}
