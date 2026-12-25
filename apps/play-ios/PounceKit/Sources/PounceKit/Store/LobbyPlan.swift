/// Why the lobby's Start can't deal yet, for the words under the rug.
public enum StartBlock: Equatable, Sendable {
    /// This phone holds no seat: only a seated phone starts the game.
    case notSeated
    /// Seats are still open. With `players` of two or more, Start can close them and deal.
    case openSeats(open: Int, players: Int)
    /// Fewer cats (people or House Cats) than the game needs (`needed`: two, or Birdwatch's
    /// four) and no open seat anyone could take.
    case notEnoughPlayers(players: Int, needed: Int = 2)
    /// Toy Tumble: these people's devices aren't connected (the server says `not_connected`).
    case offline(seats: [Int])
}

extension TableModel {
    /// The fewest cats a game needs.
    public static let minPlayers = 2

    /// Seats with a person or a House Cat in them.
    public var playerCount: Int {
        room.seats.filter { $0.kind == .human || $0.kind == .bot }.count
    }

    /// What stops Start, or nil when it deals (`canStart`). Only meaningful in the lobby.
    public var startBlock: StartBlock? {
        guard room.status == .lobby else { return nil }
        if mySeats.isEmpty { return .notSeated }
        let open = blockingSeats.count
        if open > 0 { return .openSeats(open: open, players: playerCount) }
        if playerCount < neededPlayers { return .notEnoughPlayers(players: playerCount, needed: neededPlayers) }
        let offline = offlineSeats
        return offline.isEmpty ? nil : .offline(seats: offline)
    }

    /// Toy Tumble plays live on every person's own device: the people whose device isn't here.
    /// Empty for every other game.
    public var offlineSeats: [Int] {
        guard room.isTumble else { return [] }
        return room.seats.indices.filter { room.seats[$0].kind == .human && room.seats[$0].presence != .awake }
    }

    /// Toy Tumble holds one seat per device: no pass and play.
    public var oneSeatPerDevice: Bool {
        room.isTumble
    }

    /// Start with the cats already here: closes every open seat, then starts. Nil unless open
    /// seats are the only thing in the way (two or more cats are seated). If someone takes one
    /// of those seats first, the server refuses that close and deals them in.
    public var startClosingOpenSeats: [ClientMessage]? {
        guard case .openSeats(_, let players) = startBlock, players >= neededPlayers else { return nil }
        return blockingSeats.map { .configure(seat: $0, kind: .closed) } + [.start]
    }

    /// The seat "Add a player" opens the choices for: the first open seat, else the first
    /// closed one. Nil when every seat is taken, or outside the lobby.
    public var seatToAdd: Seat? {
        guard room.status == .lobby else { return nil }
        return room.seats.firstIndex { $0.kind == .open } ?? room.seats.firstIndex { $0.kind == .closed }
    }

    /// A practice game against the House Cat: puts a House Cat in the first free seat, closes the
    /// other open seats and starts. Nil unless this phone is seated in the lobby and nobody else
    /// (no person on another phone, no House Cat) is at the table yet.
    public var practiceMessages: [ClientMessage]? {
        guard room.status == .lobby, !mySeats.isEmpty,
              !room.seats.contains(where: { $0.kind == .bot || ($0.kind == .human && !$0.yours) }),
              seatToAdd != nil else { return nil }
        // House Cats until the game has enough cats (one, or Birdwatch's three).
        let free = room.seats.indices.filter { room.seats[$0].kind == .open } + room.seats.indices.filter { room.seats[$0].kind == .closed }
        let bots = Array(free.prefix(max(neededPlayers - playerCount, 1)))
        let others = blockingSeats.filter { !bots.contains($0) }
        return shortGame + bots.map { .configure(seat: $0, kind: .bot) } + others.map { .configure(seat: $0, kind: .closed) } + [.start]
    }
}

// MARK: - The first game (first-run funnel design, part 1)

extension TableModel {
    /// Start deals now, or after one question (open seats close): two or more cats are here.
    /// The lobby lights Start for both.
    public var startLit: Bool { canStart || startClosingOpenSeats != nil }

    /// A host's first table: a House Cat in the first open seat, so Start is lit the moment the
    /// lobby opens. Nil unless this phone is seated in the lobby, nobody else (a person on
    /// another phone, a House Cat) is at the table and a seat is open. A person who arrives
    /// later takes the House Cat's seat (`RoomEntry.autoClaim`).
    public var firstTableMessages: [ClientMessage]? {
        guard room.status == .lobby, !mySeats.isEmpty,
              !room.seats.contains(where: { $0.kind == .bot || ($0.kind == .human && !$0.yours) }),
              firstOpenSeat != nil else { return nil }
        // Birdwatch needs three House Cats beside the host to deal.
        let open = blockingSeats.prefix(max(neededPlayers - playerCount, 1))
        return shortGame + open.map { .configure(seat: $0, kind: .bot) }
    }

    /// A first game and a practice game are Cat Tower's short one, so the first win comes in
    /// minutes. Nothing to send for another game, for a guest, or when it is short already.
    private var shortGame: [ClientMessage] {
        guard room.isCatTower, room.youAreHost, room.towerLevels != Rules.shortLevels else { return [] }
        return [.setOptions(RoomOptions(levels: Rules.shortLevels))]
    }

    /// Someone is being invited (a QR code on screen, a link sent): the seat they will take. An
    /// open seat if there is one (nothing to send), else the first closed seat, opened. Nil
    /// when every seat is taken by a person, or outside the lobby. A House Cat's seat counts
    /// as free too (a person takes it over), but one more open seat lets two arrive.
    public var inviteMessages: [ClientMessage]? {
        guard room.status == .lobby, !mySeats.isEmpty, firstOpenSeat == nil,
              let closed = room.seats.firstIndex(where: { $0.kind == .closed }) else { return nil }
        return [.configure(seat: closed, kind: .open)]
    }

    /// The seats a person arriving could sit in: open ones, then House Cats' (the server lets a
    /// person take over a House Cat in the lobby).
    public var takeableSeats: [Seat] {
        guard room.status == .lobby else { return [] }
        let open = room.seats.indices.filter { room.seats[$0].kind == .open }
        let bots = room.seats.indices.filter { room.seats[$0].kind == .bot }
        return open + bots
    }
}
