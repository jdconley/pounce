import Foundation

/// A player's identity as the server sees it. `id` is a lowercase UUID string
/// generated on the device; `cat` is the avatar index 0-7.
public struct Person: Codable, Hashable, Identifiable, Sendable {
    public var id: String
    public var name: String
    public var cat: Int

    public init(id: String, name: String, cat: Int) {
        self.id = id
        self.name = name
        self.cat = cat
    }
}

public enum Presence: String, Codable, Sendable { case awake, away, asleep }
public enum SeatKind: String, Codable, Sendable { case open, closed, human, bot }
public enum RoomStatus: String, Codable, Sendable { case lobby, playing, over }
public enum TurnStep: String, Codable, Sendable { case draw, play }
public enum GameStatus: String, Codable, Sendable { case playing, roundOver, gameOver }

/// Why a game ended before its last hand was played out. Absent (nil) on a game that ended the
/// usual way; a reason this build doesn't know also decodes as nil.
public enum GameEndReason: String, Codable, Sendable {
    /// Someone had laid down phase 10 and the rest of the hand couldn't change anyone's place,
    /// so the server scored the hands as they stood and ended the game.
    case decided
    /// Every other seat forfeited (§5.13): the one left wins.
    case forfeit
}
public enum DrawSource: String, Codable, Sendable { case deck, discard }

/// A seat whose phone's connection is poor (`weak`) or gone mid-game (`lost`), as the server
/// sees it. Unknown strings are kept, never rejected, so a future value can't break a snapshot.
public struct SeatLink: RawRepresentable, Codable, Hashable, Sendable {
    public let rawValue: String

    public init(rawValue: String) { self.rawValue = rawValue }

    public init(from decoder: any Decoder) throws {
        rawValue = try decoder.singleValueContainer().decode(String.self)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(rawValue)
    }

    /// Round trips are slow, or the phone missed its heartbeats.
    public static let weak = SeatLink(rawValue: "weak")
    /// The phone has gone quiet or its socket dropped: it is reconnecting.
    public static let lost = SeatLink(rawValue: "lost")
}

/// One lobby/table seat. `person` is absent (not null) for open, closed and
/// bot seats; `presence` is null for non-human seats. `link` is set only by a
/// server with links on, while playing, and only when the seat's link isn't fine.
public struct SeatView: Codable, Equatable, Sendable {
    public var kind: SeatKind
    public var person: Person?
    public var yours: Bool
    public var presence: Presence?
    public var link: SeatLink?
    /// A House Cat took this seat over when its person left a Birdwatch game (their forfeit, or
    /// retired): `kind` is `bot`, and `person` is still the one who left, for the name tag.
    public var left: Bool?

    public init(
        kind: SeatKind, person: Person? = nil, yours: Bool = false, presence: Presence? = nil, link: SeatLink? = nil,
        left: Bool? = nil
    ) {
        self.kind = kind
        self.person = person
        self.yours = yours
        self.presence = presence
        self.link = link
        self.left = left
    }

    /// A House Cat plays this seat for someone who left.
    public var isTakenOver: Bool { kind == .bot && left == true }
}

/// A server with nudges on, while a person on another phone holds the move: whether this phone may
/// nudge them (`ClientMessage.nudge`). `sent`: it already did this turn. `wait`: ms until it may
/// (0: now), counted from when the snapshot was sent.
public struct NudgeView: Codable, Equatable, Sendable {
    public var seat: Seat
    public var sent: Bool
    public var wait: Int

    public init(seat: Seat, sent: Bool = false, wait: Int = 0) {
        self.seat = seat
        self.sent = sent
        self.wait = wait
    }
}

/// While a person on another phone holds the move: the seat this phone may retire (forfeit for
/// its holder, `ClientMessage.retire`) once the move has waited days. `wait`: ms until it may
/// (0: now), counted from when the snapshot was sent.
public struct RetireView: Codable, Equatable, Sendable {
    public var seat: Seat
    public var wait: Int

    public init(seat: Seat, wait: Int = 0) {
        self.seat = seat
        self.wait = wait
    }
}

/// A server with links on: it takes `{"t":"ping"}` heartbeats every `ping` ms and move ids, and
/// `acks` are the ids of this device's moves it applied lately (oldest first).
public struct RoomLink: Codable, Equatable, Sendable {
    public var ping: Int
    public var acks: [String]

    public init(ping: Int, acks: [String] = []) {
        self.ping = ping
        self.acks = acks
    }

    private enum CodingKeys: String, CodingKey { case ping, acks }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        ping = try c.decodeIfPresent(Int.self, forKey: .ping) ?? 3000
        acks = try c.decodeIfPresent([String].self, forKey: .acks) ?? []
    }
}

/// Where a hit lands: seat `seat`'s laid group number `group`.
public struct HitTarget: Codable, Hashable, Sendable {
    public var seat: Seat
    public var group: Int

    public init(seat: Seat, group: Int) {
        self.seat = seat
        self.group = group
    }
}

/// Which end of a run a hit goes on: `start` below its lowest card, `end` above its highest.
public enum HitSide: String, Codable, Sendable {
    case start, end
}

/// What this device may see of a game. `hands` holds only the seats this
/// device controls; on the wire it is a JSON object keyed by seat number as a
/// string.
public struct GameView: Codable, Equatable, Sendable {
    public var round: Int
    public var dealer: Seat
    public var turn: Seat
    public var step: TurnStep
    public var status: GameStatus
    public var deckCount: Int
    public var discardTop: CardID?
    public var discardCount: Int
    public var phase: [Int]
    public var scores: [Int]
    public var laid: [[Group]?]
    public var handCounts: [Int]
    public var hands: [Seat: [CardID]]
    public var pendingSkip: [Bool]
    public var winners: [Seat]
    /// Set only on a game that ended early (`GameEndReason`).
    public var endReason: GameEndReason?
    /// Seats that forfeited (spec §5.13): out of the game for good, last place, never given a
    /// turn. All false from a server that predates forfeits.
    public var forfeited: [Bool]
    /// How many levels win: set only on a short game (nil is all ten). Read `levelCount`.
    public var levels: Int?

    /// How many levels this game has: a cat that finishes the last one wins.
    public var levelCount: Int { levels.map { min(max($0, 1), Rules.phases.count) } ?? Rules.phases.count }

    /// The level to show for `seat`, 1...`levelCount`: the one it is on, or the last once done.
    public func level(of seat: Seat) -> Int {
        min(max(phase.indices.contains(seat) ? phase[seat] : 0, 0) + 1, levelCount)
    }

    /// True when `seat` forfeited.
    public func isOut(_ seat: Seat) -> Bool { forfeited.indices.contains(seat) && forfeited[seat] }

    public init(
        round: Int, dealer: Seat, turn: Seat, step: TurnStep, status: GameStatus, deckCount: Int,
        discardTop: CardID?, discardCount: Int, phase: [Int], scores: [Int], laid: [[Group]?],
        handCounts: [Int], hands: [Seat: [CardID]], pendingSkip: [Bool], winners: [Seat],
        endReason: GameEndReason? = nil,
        forfeited: [Bool]? = nil, levels: Int? = nil
    ) {
        self.round = round
        self.dealer = dealer
        self.turn = turn
        self.step = step
        self.status = status
        self.deckCount = deckCount
        self.discardTop = discardTop
        self.discardCount = discardCount
        self.phase = phase
        self.scores = scores
        self.laid = laid
        self.handCounts = handCounts
        self.hands = hands
        self.pendingSkip = pendingSkip
        self.winners = winners
        self.endReason = endReason
        self.forfeited = forfeited ?? Array(repeating: false, count: phase.count)
        self.levels = levels
    }

    private enum CodingKeys: String, CodingKey {
        case round, dealer, turn, step, status, deckCount, discardTop, discardCount, phase, scores
        case laid, handCounts, hands, pendingSkip, winners, endReason, forfeited, levels
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        round = try c.decode(Int.self, forKey: .round)
        dealer = try c.decode(Seat.self, forKey: .dealer)
        turn = try c.decode(Seat.self, forKey: .turn)
        step = try c.decode(TurnStep.self, forKey: .step)
        status = try c.decode(GameStatus.self, forKey: .status)
        deckCount = try c.decode(Int.self, forKey: .deckCount)
        discardTop = try c.decodeIfPresent(CardID.self, forKey: .discardTop)
        discardCount = try c.decode(Int.self, forKey: .discardCount)
        phase = try c.decode([Int].self, forKey: .phase)
        scores = try c.decode([Int].self, forKey: .scores)
        laid = try c.decode([[Group]?].self, forKey: .laid)
        handCounts = try c.decode([Int].self, forKey: .handCounts)
        hands = try c.decode(StringKeyedSeats.self, forKey: .hands).hands
        pendingSkip = try c.decode([Bool].self, forKey: .pendingSkip)
        winners = try c.decode([Seat].self, forKey: .winners)
        // Older servers send none; a newer server's unknown reason reads as none too.
        endReason = (try? c.decodeIfPresent(String.self, forKey: .endReason)).flatMap(GameEndReason.init(rawValue:))
        forfeited = try c.decodeIfPresent([Bool].self, forKey: .forfeited) ?? Array(repeating: false, count: phase.count)
        levels = (try? c.decodeIfPresent(Int.self, forKey: .levels)) ?? nil
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(round, forKey: .round)
        try c.encode(dealer, forKey: .dealer)
        try c.encode(turn, forKey: .turn)
        try c.encode(step, forKey: .step)
        try c.encode(status, forKey: .status)
        try c.encode(deckCount, forKey: .deckCount)
        try c.encode(discardTop, forKey: .discardTop)  // null when the pile is empty
        try c.encode(discardCount, forKey: .discardCount)
        try c.encode(phase, forKey: .phase)
        try c.encode(scores, forKey: .scores)
        try c.encode(laid, forKey: .laid)
        try c.encode(handCounts, forKey: .handCounts)
        try c.encode(StringKeyedSeats(hands: hands), forKey: .hands)
        try c.encode(pendingSkip, forKey: .pendingSkip)
        try c.encode(winners, forKey: .winners)
        try c.encodeIfPresent(endReason, forKey: .endReason)
        try c.encode(forfeited, forKey: .forfeited)
        try c.encodeIfPresent(levels, forKey: .levels)
    }
}

/// `[Seat: [CardID]]` as a JSON object with string keys (a tile game's racks too: a piece id is an `Int`).
struct StringKeyedSeats: Codable {
    var hands: [Seat: [CardID]]

    init(hands: [Seat: [CardID]]) { self.hands = hands }

    init(from decoder: any Decoder) throws {
        let raw = try decoder.singleValueContainer().decode([String: [CardID]].self)
        var hands: [Seat: [CardID]] = [:]
        for (key, cards) in raw {
            guard let seat = Int(key) else {
                throw DecodingError.dataCorrupted(.init(
                    codingPath: decoder.codingPath, debugDescription: "hands key is not a seat number: \(key)"))
            }
            hands[seat] = cards
        }
        self.hands = hands
    }

    func encode(to encoder: any Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(Dictionary(uniqueKeysWithValues: hands.map { (String($0.key), $0.value) }))
    }
}

public struct RoomView: Codable, Equatable, Sendable {
    public var code: String
    /// The table's name. Every current server sends one; nil only from a server older than names.
    public var name: String?
    public var status: RoomStatus
    public var youAreHost: Bool
    public var seats: [SeatView]
    /// Cat Tower's view. Nil in the lobby, and in a room playing another game.
    public var game: GameView?
    /// Which game the room plays (`GameID`). Nil from a server older than the second game, which
    /// reads as Cat Tower.
    public var gameId: String?
    /// The tile game's view, in a room playing it (tile game spec §9.3). One key per game: the two
    /// games share event names with different payloads, so nothing here is decoded by `gameId`.
    public var tiles: TilesView?
    /// Birdwatch's view, in a room playing it, once dealt.
    public var birdwatch: BirdView?
    /// Purrtrait's view, in a room playing it, once started.
    public var purrtrait: PurrView?
    /// The TV's join key for a Purrtrait table: only in the screen's snapshot.
    public var near: RoomNear?
    /// The game's options (Birdwatch's rule set, Toy Tumble's House Cats, Purrtrait's timer); nil
    /// for a game without any.
    public var options: RoomOptions?
    /// Toy Tumble's rounds and wins, in a room playing it (`docs/live-protocol.md`).
    public var tumble: TumbleView?
    /// The table's rug and card back; nil from a server without looks (streaks off).
    public var look: Look?
    /// The Play again table's code, once someone dealt it (§10.4).
    public var rematch: String?
    /// Heartbeats and move acks; nil from a server without links (it takes neither).
    public var link: RoomLink?
    /// Who this phone may nudge now; nil from a server without nudges, or with nobody to nudge.
    public var nudge: NudgeView?
    /// The stalled seat this phone may retire, and how soon; nil with nobody to retire (or from an older server).
    public var retire: RetireView?
    /// A TV is showing this table (at least one screen is connected, or was in the last 10
    /// seconds); nil otherwise, and from a server without TV. The phone switches to the controller.
    public var screen: Bool?

    public init(
        code: String, name: String? = nil, status: RoomStatus, youAreHost: Bool, seats: [SeatView],
        game: GameView? = nil, look: Look? = nil, rematch: String? = nil, link: RoomLink? = nil,
        nudge: NudgeView? = nil, retire: RetireView? = nil, gameId: String? = nil, tiles: TilesView? = nil,
        screen: Bool? = nil, birdwatch: BirdView? = nil, options: RoomOptions? = nil, tumble: TumbleView? = nil,
        purrtrait: PurrView? = nil, near: RoomNear? = nil
    ) {
        self.code = code
        self.name = name
        self.status = status
        self.youAreHost = youAreHost
        self.seats = seats
        self.game = game
        self.look = look
        self.rematch = rematch
        self.link = link
        self.nudge = nudge
        self.retire = retire
        self.screen = screen
        self.gameId = gameId
        self.tiles = tiles
        self.birdwatch = birdwatch
        self.options = options
        self.tumble = tumble
        self.purrtrait = purrtrait
        self.near = near
    }

    /// The room plays Toy Tumble. Decided by `gameId` alone, so a room in its lobby says so too.
    public var isTumble: Bool { gameId == GameID.tumble }

    /// The table's House Cat level: the game's, else the lobby's options (Easy by default).
    public var tumbleCats: TumbleCats { tumble?.cats ?? options?.cats ?? .easy }

    /// The room plays the tile game. Decided by `gameId` alone, so a room in its lobby says so too.
    public var isTiles: Bool { gameId == GameID.tiles }

    /// The room plays Birdwatch. Decided by `gameId` alone, so a room in its lobby says so too.
    public var isBirdwatch: Bool { gameId == GameID.birdwatch }

    /// The room plays Cat Tower: no `gameId` (an older server) says so too.
    public var isCatTower: Bool { gameId == nil || gameId == GameID.catTower }

    /// Cat Tower's length: the game's, else the lobby's options (all ten by default).
    public var towerLevels: Int { game?.levelCount ?? (options?.levels == Rules.shortLevels ? Rules.shortLevels : Rules.phases.count) }

    /// The room plays Purrtrait (the TV is the easel). Decided by `gameId` alone.
    public var isPurrtrait: Bool { gameId == GameID.purrtrait }

    /// Purrtrait's seconds a turn: the game's, else the lobby's options (60 by default).
    public var purrTimer: Int { purrtrait?.timer ?? options?.timer ?? PurrTimer.standard.rawValue }

    /// The table's rule set: the dealt game's, else the lobby's options (Official by default).
    public var birdRules: BirdRules { birdwatch?.rules ?? options?.rules ?? .official }

    /// The seat on the move while the room and its game (either one) are playing; nil otherwise.
    public var liveTurn: Seat? {
        guard status == .playing else { return nil }
        if let game { return game.status == .playing ? game.turn : nil }
        if let tiles { return tiles.status == .playing ? tiles.turn : nil }
        if let birdwatch { return birdwatch.status == .playing ? birdwatch.turn : nil }
        if let purrtrait { return purrtrait.isLive ? purrtrait.drawer : nil }
        return nil
    }

    /// True when `seat` forfeited, in either game. Never in Birdwatch: a House Cat takes over.
    public func isOut(_ seat: Seat) -> Bool { game?.isOut(seat) ?? tiles?.isOut(seat) ?? purrtrait?.isOut(seat) ?? false }

    /// The name to show: the table's own, or `TableName.fallback` from an older server.
    public var title: String { name ?? TableName.fallback(code: code) }
}
