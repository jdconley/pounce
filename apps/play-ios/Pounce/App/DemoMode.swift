#if DEBUG
import Foundation
import PounceKit

/// DEBUG launch argument `-demo <lobby|lobbyReady|table|other|replay|celebrate|curtain|handoff|peek|crowded|hit|lay>`: opens a room fed
/// by a fake socket that sends one `DemoFixtures` snapshot, so the real screens render with no
/// server. `lobbyReady` is the lobby with no open seat, so the start pill is live. `other` is the table on another seat's turn (ring glow + paw marker, dimmed hand).
/// `replay` plays `DemoFixtures.replay()` twice through the real store and intent path
/// (events, then each action's snapshot), then stops; the scene logs its frame count each
/// second (`[replay]` on stdout) to check that the view pauses when nothing moves.
/// `nope` is my play step on a table that refuses every move (`bad_step`), to see a
/// provisional move roll back.
/// `celebrate` starts in the lobby and plays `DemoFixtures.celebration()` through the real
/// store and intent path: the versus intro and deal, a round over with two shelf leaps, the
/// next deal 6 s later (the server's gap), then my going out, the last leap and game over.
/// It logs like `replay`. `-slowmo <factor>` (any demo) runs the app at that speed (`Pace`),
/// socket gaps stretched to match, for screenshots of fast moments.
/// `curtain`: two seats on this phone and seat 0's turn, so the pass-and-play curtain is up;
/// hold the paw to show seat 0's hand.
/// `peek`: the same table on a remote seat's turn: the local cats row along the bottom; tap
/// one, hold, and that hand shows until a tap on the table.
/// `handoff`: two seats on this phone, seat 0's hand shown (the hold is skipped); seat 0 draws,
/// then discards and the turn goes to a remote seat, so the shown hand must turn face down at
/// once, not after the discard animates. Logs like `replay`.
/// `crowded`: six seats, five of them laid down with long runs and big sets (`DemoFixtures.crowded()`).
/// `crowdedHit`: `crowded` on my play step with my phase laid too, to profile a drag over six
/// laid rows (`[dragperf]` on stdout after each drag).
/// `hit`: my play step after laying down, with Leo's run 4-7 to hit (`DemoFixtures.hitTable()`);
/// the fake server takes each hit as the real one would and sends the event and snapshot.
/// `lay`: my play step on phase 2, not laid yet, with three 9s, a Yarn and 4-5-6 in hand
/// (`DemoFixtures.layTable()`); the fake server takes the lay-down as the real one would.
/// `over`: the celebration's finished table, opened as is, so the game over screen shows at once.
/// The bad connection indicator, from a server with links: `weak` (this phone's round trips
/// turn slow a second in), `reconnecting` (its socket drops a second in), `pending` (my play
/// step; a card is discarded by itself and the server never answers, so it waits under its
/// hourglass) and `seatLink` (Kiki's turn, Kiki's phone weak, Leo's reconnecting).
enum DemoMode: String {
    /// `lobbyFirst`: a host's first table, a House Cat already seated (first-run funnel).
    /// `lobbyGuest`: a guest's lobby at Grandma's table (no host controls up front).
    case lobbyFirst, lobbyGuest
    case lobby, lobbyReady, lobbyFamily, table, other, replay, nope, celebrate, curtain, handoff, peek, crowded, crowdedHit, hit, lay, over
    case weak, reconnecting, pending, seatLink
    /// Kiki (seat 2) forfeits a second in (§5.13): the pill, then her seat dimmed and tagged.
    case forfeited
    /// Kiki's (seat 2, asleep) move: her player card offers a nudge (`nudgeWait`: not for a
    /// minute and a half), which the demo server answers as sent.
    case nudge, nudgeWait
    /// Kiki's (seat 2, asleep) move has waited its days: her card offers to play on without
    /// her, which the demo server answers with her forfeit.
    case retire
    /// This phone's move: five seconds in (past the push priming), Leo (seat 1) nudges it.
    case nudged
    /// A TV shows the table (`screen: true`), so this phone shows just its cards (spec §3).
    /// `controller`: the `hit` table, my play step with groups to hit through the list; the fake
    /// server takes each hit. `controller-off`: Kiki's turn. `controller-curtain`: two seats on
    /// this phone (pass and play), the curtain up for seat 0.
    case controller
    case controllerOff = "controller-off", controllerCurtain = "controller-curtain"
    /// `controller-lay`: the `lay` table on Cards (Lay down in the action row). `controller-skip`:
    /// my play step on Cards with a Cucumber in hand (Leo and the House Cat can be skipped).
    case controllerLay = "controller-lay", controllerSkip = "controller-skip"
    /// The tile game at a TV (`screen: true`): `controller-tiles` is `tiles` (my move, opened),
    /// `controller-tiles-off` Kiki's move (just my stash on Cards; the House Cats play on until
    /// it is mine, or with `-tiles-hold-bots` once a UI test lets them), `controller-tiles-curtain` two seats on this phone, the curtain up for seat 0.
    /// `controller-tiles-late-off`: `tiles-late` (22 in my stash) on Kiki's move, on Cards.
    case controllerTiles = "controller-tiles", controllerTilesOff = "controller-tiles-off"
    case controllerTilesCurtain = "controller-tiles-curtain", controllerTilesLateOff = "controller-tiles-late-off"
    /// The tile game's table (`TilesDemo` has what each one shows). The only way into the game
    /// until Home offers it.
    case tiles
    case tilesEarly = "tiles-early", tilesOpened = "tiles-opened", tilesDraft = "tiles-draft"
    case tilesInvalid = "tiles-invalid", tilesLoupe = "tiles-loupe", tilesLate = "tiles-late"
    case tilesLong = "tiles-long", tilesPass = "tiles-pass", tilesOther = "tiles-other"
    case tilesCurtain = "tiles-curtain", tilesOver = "tiles-over", tilesPlay = "tiles-play"
    /// The How to play videos' tables (`apps/play-ios/HowTo/`): `howto` is Cat Tower's
    /// (`HowToSocket`: one whole turn of mine, then the other seats), `tiles-last` the tile game's
    /// last turn (three pieces left, each fits a row).
    case howto
    case tilesLast = "tiles-last"
    /// Birdwatch's table in each phase (`BirdDemo`), its lobby, and at a TV.
    case birdBid = "bird-bid", birdNest = "bird-nest", birdTrump = "bird-trump", birdPlay = "bird-play"
    case birdWatch = "bird-watch", birdPartner = "bird-partner", birdPartnerMark = "bird-partner-mark"
    case birdSix = "bird-six", birdBetween = "bird-between", birdOver = "bird-over", birdCurtain = "bird-curtain"
    case birdTV = "bird-tv", birdLobby = "bird-lobby", birdLobbyReady = "bird-lobby-ready", birdMoon = "bird-moon"
    case birdSixPlay = "bird-six-play"
    /// Toy Tumble against House Cat boxes on the device (`TumbleDemo`), its lobby, and at a TV.
    case tumblePlay = "tumble-play", tumbleSix = "tumble-six", tumbleTwo = "tumble-two", tumbleTV = "tumble-tv"
    case tumbleCountdown = "tumble-countdown", tumbleLobby = "tumble-lobby", tumbleJunk = "tumble-junk"
    /// The style checkpoint (spec §11): all nine toys, hairball rows and every badge, full size and mini.
    case tumbleSheet = "tumble-sheet"
    /// Out at a table a TV shows, with a seat that left and one away: every box that plays, big.
    case tumbleTVOut = "tumble-tv-out"
    /// Purrtrait's phone in each state (`PurrDemo`).
    case purrPick = "purr-pick", purrDraw = "purr-draw", purrWatch = "purr-watch", purrNext = "purr-next"
    case purrPaused = "purr-paused", purrReveal = "purr-reveal", purrMissed = "purr-missed", purrOver = "purr-over"
    case purrCurtain = "purr-curtain", purrLobby = "purr-lobby", purrCrowd = "purr-crowd"

    /// A tile game demo.
    var isTiles: Bool { rawValue.hasPrefix("tiles") || rawValue.hasPrefix("controller-tiles") }

    /// A Birdwatch demo.
    var isBirdwatch: Bool { rawValue.hasPrefix("bird-") }

    /// A Toy Tumble demo.
    var isTumble: Bool { rawValue.hasPrefix("tumble-") }
    /// A Purrtrait demo.
    var isPurrtrait: Bool { rawValue.hasPrefix("purr-") }

    static func from(arguments: [String] = CommandLine.arguments) -> DemoMode? {
        guard let i = arguments.firstIndex(of: "-demo"), arguments.indices.contains(i + 1) else { return nil }
        return DemoMode(rawValue: arguments[i + 1])
    }

    /// The demo's room. Rooms on a `DemoSocket` carry the standard look, as a server with streaks
    /// on sends (the look tray and Play again show); the replays don't.
    var room: RoomView {
        var room = baseRoom
        if room.look == nil, ![.replay, .celebrate, .handoff].contains(self) { room.look = .standard }
        return Self.longNames(Self.short(room))
    }

    /// `-demo-short` (any Cat Tower demo): the table plays 3 levels, every cat on one of them.
    static func short(_ room: RoomView, arguments: [String] = CommandLine.arguments) -> RoomView {
        guard arguments.contains("-demo-short"), room.isCatTower else { return room }
        var room = room
        room.options = RoomOptions(levels: Rules.shortLevels)
        room.game?.levels = Rules.shortLevels
        if let game = room.game {
            room.game?.phase = game.phase.enumerated().map { seat, phase in
                game.winners.contains(seat) ? Rules.shortLevels : phase % Rules.shortLevels
            }
        }
        return room
    }

    /// `-demo-long-names` (any demo, for the fit screenshots): every seat a person with a
    /// 20-character name, two of them alike up to the last word, and every score in three digits
    /// (Purrtrait's in two).
    static func longNames(_ room: RoomView, arguments: [String] = CommandLine.arguments) -> RoomView {
        guard arguments.contains("-demo-long-names") else { return room }
        // Seats past six (Purrtrait's ten) get longer names still.
        let names = ["Christopher Albright", "Maximiliana Winthrop", "Maximiliana Wellesly",
                     "Bartholomew Fernando", "Josephine Abernathey", "Guinevere Montgomery",
                     "Clementine Wigglesworth", "Persephone Holloway", "Ignatius Fairweather", "Wilhelmina Courtenay"]
        var room = room
        for i in room.seats.indices where room.seats[i].kind == .human || room.seats[i].kind == .bot {
            let cat = room.seats[i].person?.cat ?? i
            room.seats[i].kind = .human
            room.seats[i].person = Person(id: room.seats[i].person?.id ?? "demo-long-\(i)", name: names[i % names.count], cat: cat)
        }
        if let scores = room.game?.scores { room.game?.scores = scores.indices.map { 100 + $0 * 287 % 900 } }
        if let scores = room.tiles?.scores { room.tiles?.scores = scores.indices.map { 100 + $0 * 287 % 900 } }
        // Purrtrait's points are two digits at most in a game; seats 0 and 2 stay level at the top.
        if let scores = room.purrtrait?.scores {
            let two = [24, 19, 24, 17, 15, 12, 11, 10, 13, 16]
            room.purrtrait?.scores = scores.indices.map { two[$0 % two.count] }
        }
        return room
    }

    private var baseRoom: RoomView {
        switch self {
        case .birdBid, .birdNest, .birdTrump, .birdPlay, .birdWatch, .birdPartner, .birdPartnerMark, .birdSix, .birdBetween,
             .birdOver, .birdCurtain, .birdTV, .birdLobby, .birdLobbyReady, .birdMoon, .birdSixPlay:
            return BirdDemo.room(self)
        case .tumblePlay, .tumbleSix, .tumbleTwo, .tumbleTV, .tumbleCountdown, .tumbleLobby, .tumbleJunk, .tumbleSheet, .tumbleTVOut:
            return TumbleDemo.room(self)
        case .purrPick, .purrDraw, .purrWatch, .purrNext, .purrPaused, .purrReveal, .purrMissed, .purrOver, .purrCurtain,
             .purrLobby, .purrCrowd:
            return PurrDemo.room(self)
        case .tiles, .tilesEarly, .tilesOpened, .tilesDraft, .tilesInvalid, .tilesLoupe, .tilesLate, .tilesLong,
             .tilesPass, .tilesOther, .tilesCurtain, .tilesOver, .tilesPlay, .tilesLast,
             .controllerTiles, .controllerTilesOff, .controllerTilesCurtain, .controllerTilesLateOff:
            return TilesDemo.room(self)
        case .howto: return DemoFixtures.howTo()
        case .lobby: return DemoFixtures.lobby()
        case .lobbyFirst:
            var room = DemoFixtures.lobby()
            room.seats = [room.seats[0], SeatView(kind: .bot), SeatView(kind: .closed), SeatView(kind: .closed),
                          SeatView(kind: .closed), SeatView(kind: .closed)]
            return room
        case .lobbyGuest:
            var room = DemoFixtures.lobby()
            room.youAreHost = false
            let me = room.seats[0].person
            room.seats = [
                SeatView(kind: .human, person: Person(id: "demo-grandma", name: "Grandma", cat: 4), presence: .awake),
                SeatView(kind: .human, person: me, yours: true, presence: .awake),
                SeatView(kind: .closed), SeatView(kind: .closed), SeatView(kind: .closed), SeatView(kind: .closed),
            ]
            return room
        case .lobbyFamily: return DemoFixtures.familyLobby()
        case .lobbyReady:
            var room = DemoFixtures.lobby()
            room.seats[3] = SeatView(kind: .closed)
            return room
        case .table: return DemoFixtures.table(seats: 4, mySeat: 0, phase: 2)
        case .other:
            var room = DemoFixtures.table(seats: 4, mySeat: 0, phase: 2)
            room.game?.turn = 2
            return room
        case .replay: return DemoFixtures.replayStart()
        case .nope:
            var room = DemoFixtures.table(seats: 4, mySeat: 0, phase: 2)
            room.game?.step = .play
            return room
        case .celebrate: return DemoFixtures.lobby()
        case .curtain, .handoff: return DemoFixtures.curtain()
        case .peek:
            var room = DemoFixtures.curtain()
            room.game?.turn = 1
            return room
        case .crowded: return DemoFixtures.crowded()
        case .crowdedHit: return DemoFixtures.crowdedHit()
        case .hit: return DemoFixtures.hitTable()
        case .controller:
            var room = DemoFixtures.hitTable()
            room.screen = true
            return room
        case .controllerOff:
            var room = DemoFixtures.table(seats: 4, mySeat: 0, phase: 2)
            room.game?.turn = 2
            room.screen = true
            return room
        case .controllerLay:
            var room = DemoFixtures.layTable()
            room.screen = true
            return room
        case .controllerSkip:
            var room = DemoFixtures.table(seats: 4, mySeat: 0, phase: 2)
            room.game?.step = .play
            room.screen = true
            return room
        case .controllerCurtain:
            var room = DemoFixtures.curtain()
            room.screen = true
            return room
        case .lay: return DemoFixtures.layTable()
        case .over: return DemoFixtures.celebration().last?.room ?? DemoFixtures.lobby()
        case .weak, .reconnecting:
            var room = DemoFixtures.table(seats: 4, mySeat: 0, phase: 2)
            room.link = RoomLink(ping: 3000)
            return room
        case .pending:
            var room = DemoFixtures.table(seats: 4, mySeat: 0, phase: 2)
            room.game?.step = .play
            room.link = RoomLink(ping: 3000)
            return room
        case .forfeited:
            var room = DemoFixtures.table(seats: 4, mySeat: 0, phase: 2)
            room.game?.turn = 1
            return room
        case .nudge, .nudgeWait:
            var room = DemoFixtures.table(seats: 4, mySeat: 0, phase: 2)
            room.game?.turn = 2
            room.nudge = NudgeView(seat: 2, sent: false, wait: self == .nudgeWait ? 90_000 : 0)
            return room
        case .retire:
            var room = DemoFixtures.table(seats: 4, mySeat: 0, phase: 2)
            room.game?.turn = 2
            room.nudge = NudgeView(seat: 2, sent: false, wait: 0)
            room.retire = RetireView(seat: 2, wait: 0)
            return room
        case .nudged: return DemoFixtures.table(seats: 4, mySeat: 0, phase: 2)
        case .seatLink:
            var room = DemoFixtures.table(seats: 4, mySeat: 0, phase: 2)
            room.game?.turn = 2
            room.seats[2].presence = .awake
            room.seats[2].link = .weak
            room.seats[1].presence = .away
            room.seats[1].link = .lost
            room.link = RoomLink(ping: 3000)
            return room
        }
    }

    /// `handoff`: seat 0 draws a card, then discards it and the turn passes to seat 1.
    static func handoffSteps() -> [DemoFixtures.ReplayStep] {
        var room = DemoFixtures.curtain()
        let card: CardID = 53  // 6, calico: on no hand, row or pile in the curtain table
        room.game?.hands[0]?.append(card)
        room.game?.handCounts[0] += 1
        room.game?.deckCount -= 1
        room.game?.step = .play
        let drew = DemoFixtures.ReplayStep(events: [.drew(seat: 0, from: .deck, card: card)], room: room)
        room.game?.hands[0]?.removeAll { $0 == card }
        room.game?.handCounts[0] -= 1
        room.game?.discardTop = card
        room.game?.discardCount += 1
        room.game?.turn = 1
        room.game?.step = .draw
        let passed = DemoFixtures.ReplayStep(
            events: [.discarded(seat: 0, card: card, skipTarget: nil), .turn(seat: 1)], room: room)
        return [drew, passed]
    }

    /// `forfeited`: a beat (time to wave the push priming away), then seat 2 forfeits and its
    /// hand leaves play.
    static func forfeitSteps(_ start: RoomView) -> [DemoFixtures.ReplayStep] {
        var room = start
        room.game?.forfeited[2] = true
        room.game?.handCounts[2] = 0
        return [
            DemoFixtures.ReplayStep(events: [], room: start),
            DemoFixtures.ReplayStep(events: [.forfeited(seat: 2)], room: room),
        ]
    }

    /// The fake socket behind this demo. `-on-tv`: every snapshot it sends has a TV at the table
    /// (`OnTVSocket`), so `replay`, `celebrate` and `howto` play on Cards.
    func makeSocket() -> any RoomSocketing {
        let socket = baseSocket()
        return CommandLine.arguments.contains("-on-tv") ? OnTVSocket(socket) : socket
    }

    private func baseSocket() -> any RoomSocketing {
        if isTiles { return TilesDemo.socket(self) }
        if isBirdwatch { return BirdDemo.socket(self) }
        if isTumble { return TumbleDemo.socket(self) }
        if isPurrtrait { return PurrDemo.socket(self) }
        return switch self {
        case .replay: ReplaySocket(start: DemoFixtures.replayStart(), steps: DemoFixtures.replay(), loops: 2)
        case .handoff: ReplaySocket(start: room, steps: Self.handoffSteps(), loops: 1)
        case .forfeited: ReplaySocket(start: room, steps: Self.forfeitSteps(room), loops: 1)
        case .celebrate: CelebrateSocket()
        case .howto: HowToSocket(room: room)
        case .nope: DemoSocket(room: room, refusing: true)
        case .hit, .crowdedHit, .controller: DemoSocket(room: room, hits: true)
        case .lay, .controllerLay: DemoSocket(room: room, lays: true)
        case .weak: DemoSocket(room: room, script: [(.seconds(1), .link(.weak))])
        case .reconnecting: DemoSocket(room: room, script: [(.seconds(1), .disconnected), (.zero, .connecting)])
        case .nudged: DemoSocket(room: room, script: [(.seconds(5), .message(.nudged(seat: 0, from: 1)))])
        default: DemoSocket(room: room)
        }
    }
}

/// DEBUG `-on-tv`: a demo's socket with a TV at its table (`RoomView.screen`), so its game plays on
/// Cards. Everything else passes through as it is.
final class OnTVSocket: RoomSocketing {
    let events: AsyncStream<SocketEvent>
    private let inner: any RoomSocketing

    init(_ inner: any RoomSocketing) {
        self.inner = inner
        let source = inner.events
        events = AsyncStream { continuation in
            let pump = Task {
                for await event in source {
                    if case .message(.snapshot(let version, let seq, var room)) = event {
                        room.screen = true
                        continuation.yield(.message(.snapshot(protocol: version, seq: seq, room: room)))
                    } else {
                        continuation.yield(event)
                    }
                }
                continuation.finish()
            }
            continuation.onTermination = { _ in pump.cancel() }
        }
    }

    func start() async { await inner.start() }
    func send(_ m: ClientMessage) async throws { try await inner.send(m) }
    func reconnectNow() async { await inner.reconnectNow() }
    func stop() async { await inner.stop() }
}

/// `-demo celebrate`: the lobby, then each `DemoFixtures.celebration()` step (its events, then
/// its snapshot) after the gap before it. The gaps follow the real server: the next round is
/// dealt 6 s after `roundOver`.
actor CelebrateSocket: RoomSocketing {
    nonisolated let events: AsyncStream<SocketEvent>
    private let continuation: AsyncStream<SocketEvent>.Continuation
    private var player: Task<Void, Never>?
    /// Seconds before each step: start, lay down, Kiki out, next deal, lay down, go out.
    static let gaps: [Double] = [1.5, 4.5, 1.6, 6, 3.5, 1.4]

    init() {
        (events, continuation) = AsyncStream.makeStream(of: SocketEvent.self)
    }

    func start() async {
        continuation.yield(.connected)
        continuation.yield(.message(.snapshot(protocol: PounceKit.protocolVersion, seq: 1, room: DemoFixtures.lobby())))
        guard player == nil else { return }
        let continuation = continuation
        player = Task {
            var seq = 1
            for (i, step) in DemoFixtures.celebration().enumerated() {
                try? await Task.sleep(for: .seconds(Pace.seconds(Self.gaps[i % Self.gaps.count])))
                guard !Task.isCancelled else { return }
                print("[celebrate] step \(i) events=\(step.events.count)")
                for event in step.events {
                    seq += 1
                    continuation.yield(.message(.event(seq: seq, event: .game(event))))
                }
                if step.events.isEmpty { seq += 1 }
                continuation.yield(.message(.snapshot(protocol: PounceKit.protocolVersion, seq: seq, room: step.room)))
            }
            print("[celebrate] done")
        }
    }

    func send(_ m: ClientMessage) async throws {}

    func reconnectNow() async {}

    func stop() async {
        player?.cancel()
        continuation.finish()
    }
}

/// `-demo replay` / `handoff`: the start snapshot, then every step (its events, then its
/// snapshot, seqs counting up like the server's) every `gap`, `loops` times over.
actor ReplaySocket: RoomSocketing {
    nonisolated let events: AsyncStream<SocketEvent>
    private let continuation: AsyncStream<SocketEvent>.Continuation
    private let startRoom: RoomView
    private let steps: [DemoFixtures.ReplayStep]
    private let loops: Int
    private var player: Task<Void, Never>?
    static let gap: Duration = .milliseconds(1300)

    init(start: RoomView, steps: [DemoFixtures.ReplayStep], loops: Int) {
        startRoom = start
        self.steps = steps
        self.loops = loops
        (events, continuation) = AsyncStream.makeStream(of: SocketEvent.self)
    }

    func start() async {
        continuation.yield(.connected)
        continuation.yield(.message(.snapshot(protocol: PounceKit.protocolVersion, seq: 1, room: startRoom)))
        guard player == nil else { return }
        let continuation = continuation
        let loops = loops
        let steps = steps
        player = Task {
            var seq = 1
            try? await Task.sleep(for: .seconds(Pace.seconds(2)))
            for loop in 0..<loops {
                print("[replay] loop \(loop + 1) start")
                for step in steps {
                    guard !Task.isCancelled else { return }
                    for event in step.events {
                        seq += 1
                        continuation.yield(.message(.event(seq: seq, event: .game(event))))
                    }
                    continuation.yield(.message(.snapshot(protocol: PounceKit.protocolVersion, seq: seq, room: step.room)))
                    try? await Task.sleep(for: Pace.duration(Self.gap))
                }
            }
            print("[replay] done")
        }
    }

    func send(_ m: ClientMessage) async throws {}

    func reconnectNow() async {}

    func stop() async {
        player?.cancel()
        continuation.finish()
    }
}

/// A room socket that connects at once, sends one snapshot and ignores everything sent to it
/// (or, `refusing`, answers every game action with `bad_step` after a moment).
actor DemoSocket: RoomSocketing {
    nonisolated let events: AsyncStream<SocketEvent>
    private let continuation: AsyncStream<SocketEvent>.Continuation
    private var room: RoomView
    private let refusing: Bool
    /// Takes hits like the server: the card joins the group (on the `side` asked for), then
    /// the `hit` event and a snapshot.
    private let hits: Bool
    /// Takes a lay-down like the server (`Rules.matchPhase`), then the `laidDown` event and a
    /// snapshot.
    private let lays: Bool
    /// Socket events played after the snapshot, each after its wait (the bad connection demos).
    private let script: [(Duration, SocketEvent)]
    private var seq = 1

    init(room: RoomView, refusing: Bool = false, hits: Bool = false, lays: Bool = false, script: [(Duration, SocketEvent)] = []) {
        self.room = room
        self.refusing = refusing
        self.hits = hits
        self.lays = lays
        self.script = script
        (events, continuation) = AsyncStream.makeStream(of: SocketEvent.self)
    }

    func start() async {
        continuation.yield(.connected)
        continuation.yield(.message(.snapshot(protocol: PounceKit.protocolVersion, seq: 1, room: room)))
        let continuation = continuation
        let script = script
        Task {
            for (wait, event) in script {
                try? await Task.sleep(for: wait)
                continuation.yield(event)
            }
        }
    }

    /// Play again's table in every demo.
    static let rematchCode = "NWCDF"

    func send(_ m: ClientMessage) async throws {
        if hits, case .act(let seat, .hit(let card, let target, let side), _) = m { return hit(seat: seat, card: card, target: target, side: side) }
        if lays, case .act(let seat, .layDown(let groups), _) = m { return layDown(seat: seat, groups: groups) }
        if case .setLook(let rug, let back) = m { return setLook(rug: rug, back: back) }
        if case .swapSeats(let a, let b) = m, room.status == .lobby, room.seats.indices.contains(a), room.seats.indices.contains(b) {
            // As the server: the host's two seats trade places.
            room.seats.swapAt(a, b)
            seq += 1
            continuation.yield(.message(.snapshot(protocol: PounceKit.protocolVersion, seq: seq, room: room)))
            return
        }
        if case .setOptions(let options) = m, room.status == .lobby {
            // As the server: the host's choice, for everyone.
            room.options = options
            seq += 1
            continuation.yield(.message(.snapshot(protocol: PounceKit.protocolVersion, seq: seq, room: room)))
            return
        }
        if case .nudge(let seat) = m {
            // As the server: the nudge went, and this turn's is spent.
            try? await Task.sleep(for: Pace.duration(.milliseconds(300)))
            room.nudge?.sent = true
            continuation.yield(.message(.nudgeSent(seat: seat)))
            return
        }
        if case .retire(let seat) = m {
            // As the server: the seat forfeits and the move goes on.
            try? await Task.sleep(for: Pace.duration(.milliseconds(300)))
            let next = (seat + 1) % room.seats.count
            room.game?.forfeited[seat] = true
            room.game?.handCounts[seat] = 0
            room.game?.turn = next
            room.nudge = nil
            room.retire = nil
            seq += 1
            continuation.yield(.message(.event(seq: seq, event: .game(.forfeited(seat: seat)))))
            continuation.yield(.message(.snapshot(protocol: PounceKit.protocolVersion, seq: seq, room: room)))
            return
        }
        if case .rematch = m {
            try? await Task.sleep(for: Pace.duration(.milliseconds(300)))
            room.rematch = Self.rematchCode
            continuation.yield(.message(.rematch(code: Self.rematchCode)))
            return
        }
        guard refusing, case .act = m else { return }
        try? await Task.sleep(for: Pace.duration(.milliseconds(400)))
        continuation.yield(.message(.error(.badStep)))
    }

    func reconnectNow() async {}

    func stop() async {
        continuation.finish()
    }

    /// As the server: the look event from this phone's seat, then the snapshot.
    private func setLook(rug: String?, back: String?) {
        let now = room.look ?? .standard
        let look = Look(rug: rug ?? now.rug, back: back ?? now.back)
        room.look = look
        seq += 1
        let seat = room.seats.firstIndex { $0.yours } ?? 0
        continuation.yield(.message(.event(seq: seq, event: .look(seat: seat, look: look))))
        continuation.yield(.message(.snapshot(protocol: PounceKit.protocolVersion, seq: seq, room: room)))
    }

    private func layDown(seat: Seat, groups: [LayGroup]) {
        print("[lay] sent \(groups.map { "\($0.cards) start \($0.runStart.map(String.init) ?? "-")" })")
        guard var game = room.game, let built = Rules.matchPhase(game.phase[seat], groups: groups) else {
            continuation.yield(.message(.error(.badGroups)))
            return
        }
        let used = Set(built.flatMap(\.cards))
        game.laid[seat] = built
        game.hands[seat]?.removeAll { used.contains($0) }
        game.handCounts[seat] -= used.count
        room.game = game
        seq += 1
        continuation.yield(.message(.event(seq: seq, event: .game(.laidDown(seat: seat, groups: built)))))
        continuation.yield(.message(.snapshot(protocol: PounceKit.protocolVersion, seq: seq, room: room)))
    }

    private func hit(seat: Seat, card: CardID, target: HitTarget, side: HitSide?) {
        guard var game = room.game, var groups = game.laid[safe: target.seat] ?? nil, groups.indices.contains(target.group),
              let group = Rules.canHit(groups[target.group], card: card, side: side) else {
            continuation.yield(.message(.error(.badTarget)))
            return
        }
        groups[target.group] = group
        game.laid[target.seat] = groups
        game.hands[seat]?.removeAll { $0 == card }
        game.handCounts[seat] -= 1
        room.game = game
        seq += 1
        continuation.yield(.message(.event(seq: seq, event: .game(.hit(seat: seat, card: card, target: target, group: group)))))
        continuation.yield(.message(.snapshot(protocol: PounceKit.protocolVersion, seq: seq, room: room)))
    }
}
#endif
