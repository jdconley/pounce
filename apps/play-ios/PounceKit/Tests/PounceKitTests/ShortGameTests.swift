import Foundation
import Testing
@testable import PounceKit

/// Cat Tower's short game (3 levels): the server's samples (play-api's
/// `fixtures/protocol/short-*.json`), what the lobby sends for one, and what every screen counts.
@Suite struct ShortGameTests {
    private func room(_ name: String) throws -> RoomView {
        let json = try #require(try Fixtures.shortServerMessages().first { $0.name == name }).json
        guard case .snapshot(_, _, let room) = try Codec.decode(json) else { throw Fixtures.FixtureError.malformed(name) }
        return room
    }

    /// The sample game with these phases.
    private func model(phase: [Int], levels: Int? = 3) throws -> TableModel {
        var room = try room("short-playing")
        room.game?.phase = phase
        room.game?.levels = levels
        if levels == nil { room.options = nil }
        return TableModel(room: room)
    }

    @Test func readsTheServersShortTables() throws {
        let lobby = try room("short-lobby")
        #expect(lobby.isCatTower)
        #expect(lobby.options == RoomOptions(levels: 3))
        #expect(lobby.towerLevels == 3)
        let playing = try room("short-playing")
        #expect(playing.game?.levels == 3)
        #expect(playing.towerLevels == 3)
        // The view goes round again as it came.
        let again = try JSONDecoder().decode(GameView.self, from: JSONEncoder().encode(playing.game))
        #expect(again == playing.game)
    }

    @Test func aTableThatSaysNothingHasTenLevels() throws {
        let full = try model(phase: [0, 0], levels: nil)
        #expect(full.game?.levelCount == 10)
        #expect(full.room.towerLevels == 10)
        #expect(!String(decoding: try JSONEncoder().encode(full.game), as: UTF8.self).contains("levels"))
        // A length this build can't read is a full game, never a broken room.
        #expect(try JSONDecoder().decode(RoomOptions.self, from: Data(#"{"levels":"lots"}"#.utf8)).levels == nil)
    }

    @Test func asksForALengthInTheServersWords() throws {
        for (levels, name) in [(3, "setOptions-3"), (10, "setOptions-10")] {
            let json = try #require(try Fixtures.shortClientMessages().first { $0.name == name }).json
            let mine = try JSONSerialization.jsonObject(with: Data(try Codec.encode(.setOptions(RoomOptions(levels: levels))).utf8)) as! NSObject
            let theirs = try JSONSerialization.jsonObject(with: Data(json.utf8)) as! NSObject
            #expect(mine.isEqual(theirs), "\(name)")
        }
    }

    @Test func aFirstTableAsksForAShortGameOnlyWhenItCan() {
        func lobby(host: Bool = true, gameId: String? = nil, options: RoomOptions? = nil) -> TableModel {
            let me = SeatView(kind: .human, person: Person(id: "p", name: "P", cat: 0), yours: true, presence: .awake)
            return TableModel(room: RoomView(
                code: "BCDFG", status: .lobby, youAreHost: host,
                seats: [me, SeatView(kind: .open), SeatView(kind: .closed)], gameId: gameId, options: options))
        }
        let short = ClientMessage.setOptions(RoomOptions(levels: 3))
        #expect(lobby().firstTableMessages?.first == short)
        #expect(lobby(gameId: GameID.catTower).practiceMessages?.first == short)
        #expect(lobby(host: false).firstTableMessages == [.configure(seat: 1, kind: .bot)], "only the host sets it")
        #expect(lobby(options: RoomOptions(levels: 3)).firstTableMessages == [.configure(seat: 1, kind: .bot)], "short already")
        #expect(lobby(gameId: GameID.tiles).firstTableMessages == [.configure(seat: 1, kind: .bot)], "another game")
    }

    @Test func theLastLevelIsTheThirdEverywhere() throws {
        let table = try model(phase: [3, 1])
        let game = try #require(table.game)
        #expect(game.level(of: 0) == 3 && game.level(of: 1) == 2 && game.level(of: 9) == 1)
        #expect(PhaseMark.seat(0, in: game)?.isDone == true)
        #expect(PhaseMark.seat(1, in: game)?.text == "L2")
        let ladder = PhaseLadder(model: table, focus: 0)
        #expect(ladder.rungs.map(\.index) == [0, 1, 2])
        #expect(ladder.rungs.allSatisfy { $0.index < 2 ? $0.isDone : $0.seats == [0] })
        let card = try #require(PlayerCard.make(model: table, seat: 0, streaks: nil))
        #expect(card.phase == 3 && card.levels == 3 && card.phaseText == nil)
        // The same phase in a full game is level 4.
        let full = try #require(try model(phase: [3, 1], levels: nil).game)
        #expect(full.level(of: 0) == 4 && PhaseMark.seat(0, in: full)?.text == "L4")
    }

    /// Ten shelves stand where they always did; three stand on the tower's foot, inside its frame,
    /// far enough apart for a cat, on the smallest phone and on a TV.
    @Test(arguments: [CGSize(width: 375, height: 667), CGSize(width: 440, height: 956), CGSize(width: 1194, height: 834)])
    func theTowerFitsItsShelves(size: CGSize) {
        let l = TableLayout(size: size, safeTop: 20, safeBottom: 0, opponents: 5)
        let full = l.tower(levels: 10)
        #expect(full.frame == l.towerFrame)
        for i in 0..<10 { #expect(full.shelf(i) == l.shelf(i)) }
        let short = l.tower(levels: 3)
        #expect(short.frame.minY == l.towerFrame.minY && short.frame.maxY <= l.towerFrame.maxY + 0.01)
        #expect(short.step >= l.towerHeadSize + 4, "a cat fits between two shelves")
        #expect(short.step > full.step)
        for i in 0..<3 { #expect(short.frame.contains(short.shelf(i))) }
    }
}
