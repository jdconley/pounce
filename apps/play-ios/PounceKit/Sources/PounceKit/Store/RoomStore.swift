import Foundation
import Observation

/// The live state of one room, kept by applying the server's protocol-1 client
/// contract (spec §7.3) to the socket's events, plus the ordered animation
/// intents the table scene plays.
///
/// - Every protocol-1 snapshot is applied, even one whose `seq` equals `lastSeq`
///   (the reconnect snapshot after a drop), and clears the in-flight lock.
/// - Events apply only when `seq == lastSeq + 1`; older ones are ignored and a gap
///   drops the event and reconnects for a fresh snapshot. Events animate; the
///   server follows every game action with a snapshot at the seq of its last
///   event, which carries the truth. Only turn, step and status are folded in
///   from events, so the scene's timing is right before that snapshot lands.
/// - At most one `act` is in flight. The snapshot that follows it (R13: every
///   successful action ends with one), an error, or a send that never left releases
///   it; its game events and a disconnect do not, so a quick second gesture can't
///   act on the room before the action's truth lands. A send that never left yields
///   `.rejected(.notSent)` so the scene rolls the provisional move back.
/// - With a server that has links (`room.link`), each `act` carries a move id and stays pending
///   until a snapshot lists it in `link.acks` (or an error refuses it). A snapshot that doesn't
///   list it keeps the lock; the first snapshot on a newer connection sends it again, same id,
///   which the server applies once. Without links, any snapshot releases the lock as before.
/// - `closed`, `notFound`, `locked` and `needsUpdate` are terminal: later messages are ignored.
///   `stalled` survives snapshots too (the bot clock stays stopped), but the room
///   keeps updating.
/// - Nudges: `nudge(seat:)` sends one when `nudgeButton(for:)` is `.ready`. Its `nudgeSent` marks
///   the turn's nudge sent; an error while it's pending (too soon, not their turn) only clears it.
///   A `nudged` for one of this phone's seats becomes `nudgeNotice`.
/// - A screen (`role: .screen`, a TV: docs/tv-protocol.md) only watches. It holds no seat, so it
///   sends nothing of its own: no move, aim, nudge, lobby or presence message. Its socket's
///   heartbeat still goes. A room that won't take it as its screen is `notFound`, as a missing
///   one is. It shows the aims the server relays like any other device.
@MainActor @Observable public final class RoomStore {
    public let code: String
    /// How this device joined the room's socket: nil for a phone, `.screen` for a TV.
    public let role: RoomRole?
    public private(set) var room: RoomView?
    public private(set) var phase: RoomPhase = .connecting
    /// Why the phase is `needsUpdate`, when the server said (app updates design §4): the app is
    /// too old, or this table's game needs a newer one. Nil for a snapshot of another protocol.
    public private(set) var refusal: UpdateRefusal?
    /// True once this phone has sent a real gameplay move or ink stroke in this room session.
    public private(set) var acted = false
    /// -1 before the first snapshot.
    public private(set) var lastSeq = -1
    /// The seq up to which `room` holds every event's full effect (-1 before the first
    /// snapshot): the last snapshot's, or a presence event right after it (presence is
    /// folded in whole). Game events after it only fold in turn, step and status, so a
    /// table drawn from `room` shows events up to here, not up to `lastSeq`.
    public private(set) var settledSeq = -1
    public private(set) var actionInFlight = false
    public private(set) var connected = false
    /// The open connection's quality (`.link` socket events); `good` on every new connection.
    public private(set) var linkQuality: LinkQuality = .good
    /// The in-flight move, while the server hasn't acked it (only with a server that has links).
    public private(set) var pendingMove: PendingMove?
    public private(set) var moveCode: MoveCode?
    public private(set) var lastError: ErrorCode?
    /// Goes up every time the server rejects a room action with `pass_required`, so repeated
    /// taps on Start or Play again always reopen the pass prompt.
    public private(set) var passRequiredSerial = 0
    /// Goes up whenever an applied room's round, turn or status differs from the previous one
    /// (see `TurnEpoch`), from snapshots and from the turn and status folded in from events.
    /// 0 before the first snapshot. Pass-and-play (`pass`) and the scene key a reveal on it, so
    /// a reveal never survives its turn.
    public private(set) var turnEpoch = 0
    /// Pass-and-play for this phone (spec §5.9), updated with every room the store applies, so
    /// the curtain always matches the room. Never from the shell's `onChange`: SwiftUI calls an
    /// `onChange` action at most once per frame and drops a second change in that frame, which
    /// left a pass-and-play seat's turn face down with no curtain until some later message.
    public private(set) var pass = PassAndPlay()
    /// The last `look` event (§9.4): who changed the table and to what. `serial` goes up with
    /// each, so the same look twice still floats its pill. Nil until one arrives.
    public private(set) var lookChange: LookChange?
    /// The last `forfeited` event (§5.13): whose seat left the game. `serial` goes up with each.
    /// Nil until one arrives.
    public private(set) var forfeitNotice: ForfeitNotice?
    /// The last `houseCat` event (Birdwatch): whose person left, so a House Cat plays on for them.
    /// `serial` goes up with each. Nil until one arrives.
    public private(set) var houseCatNotice: ForfeitNotice?
    /// Play again's table (§10.4): from `{t:"rematch"}`, or a snapshot that already has one.
    public private(set) var rematch: String?
    /// When this phone may nudge `room.nudge`'s seat: the snapshot's wait from when it arrived.
    /// Nil when the room has nobody to nudge.
    public private(set) var nudgeReadyAt: Date?
    /// The seat of a nudge sent and not answered yet.
    public private(set) var nudgePending: Seat?
    /// When this phone may retire `room.retire`'s seat: the snapshot's wait from when it arrived.
    /// Nil when the room has nobody to retire.
    public private(set) var retireReadyAt: Date?
    /// The last `nudged` for one of this phone's seats: whose, and who nudged. `serial` goes up
    /// with each. Nil until one arrives.
    public private(set) var nudgeNotice: NudgeNotice?
    /// What each other seat's player is pointing at right now, for a table with a TV
    /// (docs/tv-protocol.md, `aim`). Cleared whenever the turn or the status changes (`turnEpoch`),
    /// and a seat's entry goes when it sends a clear.
    public private(set) var aims: [Seat: GameAim] = [:]
    /// Each `{t:"streak"}` for this device's people: pair, person, view. Set by the session.
    @ObservationIgnored public var onStreak: ((String, String, StreakView) -> Void)?
    /// Toy Tumble's live stream (relays, hits, syncs, seat links), already decoded off the main
    /// thread, for the table's `TumbleTable`. Not room state: the store keeps none of it.
    @ObservationIgnored public var onTumble: ((TumbleMessage) -> Void)?
    /// Purrtrait's ink for the turn on now (the TV's stream, the drawer's own after a reconnect).
    /// Never observed: the easel listens to it.
    @ObservationIgnored public let ink = InkFeed()
    /// Purrtrait: the server said the turn's easel is full. `serial` goes up with each.
    public private(set) var easelFull: ForfeitNotice?

    /// This phone's connection as the table shows it.
    public enum Connection: Equatable, Sendable {
        case good, weak, reconnecting
    }

    public var connection: Connection {
        guard connected else { return .reconnecting }
        return linkQuality == .weak ? .weak : .good
    }

    /// A move sent and not yet acked, with the connection it was last sent on.
    public struct PendingMove: Equatable, Sendable {
        public let id: String
        public let seat: Seat
        public let move: Move
        fileprivate var connection: Int

        /// Cat Tower's action; nil for another game's move.
        public var action: Action? {
            if case .catTower(let action) = move { return action }
            return nil
        }
    }

    /// One game action of either game, as `act` sends it.
    public enum Move: Equatable, Sendable {
        case catTower(Action)
        case tiles(TilesAction)
        case birdwatch(BirdAction)
        case purrtrait(PurrAction)

        func message(seat: Seat, id: String?) -> ClientMessage {
            switch self {
            case .catTower(let action): .act(seat: seat, action: action, id: id)
            case .tiles(let action): .actTiles(seat: seat, action: action, id: id)
            case .birdwatch(let action): .actBirdwatch(seat: seat, action: action, id: id)
            case .purrtrait(let action): .actPurrtrait(seat: seat, action: action, id: id)
            }
        }

        var isForfeit: Bool {
            switch self {
            case .catTower(.forfeit), .tiles(.forfeit): true
            default: false
            }
        }
    }

    public struct LookChange: Equatable, Sendable {
        public var seat: Seat
        public var look: Look
        public var serial: Int
    }

    public struct ForfeitNotice: Equatable, Sendable {
        public var seat: Seat
        public var serial: Int
    }

    public struct NudgeNotice: Equatable, Sendable {
        /// The nudged seat (this phone's).
        public var seat: Seat
        /// Who nudged.
        public var from: Seat
        public var serial: Int
    }

    /// The player card's Nudge button for a seat.
    public enum NudgeButton: Equatable, Sendable {
        /// Tap to nudge.
        case ready
        /// Not yet: the turn is too new, or this phone's last nudge here too recent.
        case wait(until: Date)
        /// Sent, not answered yet.
        case sending
        /// This turn's nudge went.
        case sent
    }
    /// Single consumer (the table scene). Unbounded, so no intent is ever dropped.
    @ObservationIgnored public let intents: AsyncStream<TableIntent>

    @ObservationIgnored private let continuation: AsyncStream<TableIntent>.Continuation
    @ObservationIgnored private let socket: any RoomSocketing
    /// Bumped by every `act`, so a late send failure only releases its own lock.
    @ObservationIgnored private var actToken = 0
    /// Socket calls still running; each removes itself when done.
    @ObservationIgnored private var socketTasks: [Int: Task<Void, Never>] = [:]
    /// The last send queued; each send waits for the one before it, so the server
    /// sees messages in the order they were made.
    @ObservationIgnored private var lastSend: Task<Void, Never>?
    @ObservationIgnored private var nextTaskID = 0
    @ObservationIgnored private var epochs = TurnEpoch()
    /// Connections opened so far: a pending move sent on an older one goes again.
    @ObservationIgnored private var connections = 0
    @ObservationIgnored private let makeMoveID: () -> String
    @ObservationIgnored private let clock: () -> Date
    /// Waits out the rest of an aim's 120 ms; a test holds it.
    @ObservationIgnored private let aimSleep: @Sendable (Duration) async -> Void
    /// When the last aim went out, and the latest one held back until 120 ms after it.
    @ObservationIgnored private var aimSentAt: Date?
    @ObservationIgnored private var heldAim: (seat: Seat, aim: GameAim)?
    @ObservationIgnored private var aimTask: Task<Void, Never>?

    /// At most one aim goes out per this long.
    static let aimInterval: Duration = .milliseconds(120)

    /// `role` must be the one `socket` connects with; the convenience init below keeps them together.
    public init(
        code: String, socket: any RoomSocketing, role: RoomRole? = nil, makeMoveID: @escaping () -> String = { UUID().uuidString },
        clock: @escaping () -> Date = Date.init,
        aimSleep: @escaping @Sendable (Duration) async -> Void = { try? await Task.sleep(for: $0) }
    ) {
        self.code = code
        self.role = role
        self.socket = socket
        self.makeMoveID = makeMoveID
        self.clock = clock
        self.aimSleep = aimSleep
        (intents, continuation) = AsyncStream.makeStream(of: TableIntent.self, bufferingPolicy: .unbounded)
    }

    /// A store with its own `RoomSocket`, joined as `role` (`?role=screen` for a TV).
    public convenience init(
        code: String, config: APIConfig, role: RoomRole? = nil,
        credential: @escaping @Sendable () async throws -> DeviceCredential,
        connector: any WebSocketConnector = URLSessionWebSocketConnector()
    ) {
        let socket = RoomSocket(code: code, config: config, role: role, credential: credential, connector: connector)
        self.init(code: code, socket: socket, role: role)
    }

    /// A TV watching the table: it holds no seat and sends nothing of its own.
    public var isScreen: Bool { role == .screen }

    /// Starts the socket and applies its events until the stream ends.
    public func run() async {
        await socket.start()
        for await event in socket.events {
            handle(event)
        }
    }

    /// Stops the socket and ends `intents`.
    public func close() async {
        aimTask?.cancel()
        aimTask = nil
        heldAim = nil
        await socket.stop()
        continuation.finish()
    }

    /// Sends one game action, locking game input until the server answers.
    /// Returns false, sending nothing, while another action is in flight or
    /// outside play.
    @discardableResult public func act(seat: Seat, _ action: Action) -> Bool {
        act(seat: seat, move: .catTower(action))
    }

    /// `act` for a turn in the tile game: the same lock, move id and resend rules.
    @discardableResult public func actTiles(seat: Seat, _ action: TilesAction) -> Bool {
        act(seat: seat, move: .tiles(action))
    }

    /// `act` for a Birdwatch move: the same lock, move id and resend rules.
    @discardableResult public func actBirdwatch(seat: Seat, _ action: BirdAction) -> Bool {
        act(seat: seat, move: .birdwatch(action))
    }

    /// `act` for a Purrtrait move (a word pick, who got it, give up): the same lock and move id.
    @discardableResult public func actPurrtrait(seat: Seat, _ action: PurrAction) -> Bool {
        act(seat: seat, move: .purrtrait(action))
    }

    /// Sends one `ink` message from the drawer's device, in order with everything else, never
    /// waiting on the move lock (ink is not a move). `failed` runs if it never left the device
    /// (the socket was down), so the drawer's model can send it again after the reconnect.
    /// `last` marks the final message of a reply to `inkResend`.
    public func sendInk(seat: Seat, turn: String, ops: [InkOp], last: Bool = false, failed: @escaping @MainActor () -> Void = {}) {
        guard !isScreen, !ops.isEmpty else { return }
        acted = true
        let message = ClientMessage.ink(seat: seat, turn: turn, ops: ops, last: last)
        callSocket(inOrder: true) { socket in
            do { try await socket.send(message) } catch { failed() }
        }
    }

    private func act(seat: Seat, move: Move) -> Bool {
        guard !isScreen, !actionInFlight, phase == .playing else { return false }
        if !move.isForfeit { acted = true }
        actionInFlight = true
        actToken += 1
        let token = actToken
        let id = room?.link != nil ? makeMoveID() : nil
        if let id { pendingMove = PendingMove(id: id, seat: seat, move: move, connection: connections) }
        let message = move.message(seat: seat, id: id)
        callSocket(inOrder: true) { [weak self] socket in
            do {
                try await socket.send(message)
            } catch {
                guard let self, self.actionInFlight, self.actToken == token else { return }
                // A pending move waits for the next connection and goes again then.
                if let id, self.pendingMove?.id == id { return }
                // Never left the device: input must not stick, and the scene's
                // provisional move goes back (no server error will come for it).
                self.actionInFlight = false
                self.continuation.yield(.rejected(.notSent))
            }
        }
        return true
    }

    /// Sends a lobby, presence or move message. Never locks; replies arrive as
    /// snapshots (or an error that nopes the last control). Asking for a move code
    /// drops the one held, since the server replaces a seat's code.
    /// A screen sends none: it holds no seat to play, claim, or be present in.
    public func send(_ message: ClientMessage) {
        guard !isScreen else { return }
        if case .moveSeat = message { moveCode = nil }
        callSocket(inOrder: true) { socket in try? await socket.send(message) }
    }

    // MARK: aiming

    /// Tells the table where `seat`'s player is pointing; nil clears it. At most one goes out per
    /// 120 ms, the latest trailing. A clear goes at once and drops any aim still held. Tuna Tiles'
    /// empty sets are dropped first, as the contract asks of clients.
    /// Nothing goes unless the table has a TV (`room.screen`): a server without TV answers an
    /// aim `bad_message`, which would read as a refused move. Nor does a draft over the contract's
    /// limits (`trimmed`): the TV keeps the last good aim.
    public func aim(seat: Seat, _ aim: GameAim?) {
        guard room?.screen == true, !isScreen else {
            aimTask?.cancel()
            aimTask = nil
            heldAim = nil
            return
        }
        guard let raw = aim else {
            aimTask?.cancel()
            aimTask = nil
            heldAim = nil
            aimSentAt = clock()
            send(.aim(seat: seat, aim: nil))
            return
        }
        guard let aim = Self.trimmed(raw) else { return }
        let now = clock()
        let wait = aimSentAt.map { Self.aimInterval - .seconds(now.timeIntervalSince($0)) } ?? .zero
        guard wait > .zero else {
            heldAim = nil
            aimTask?.cancel()
            aimTask = nil
            aimSentAt = now
            send(.aim(seat: seat, aim: aim))
            return
        }
        heldAim = (seat, aim)
        guard aimTask == nil else { return }
        let sleep = aimSleep
        aimTask = Task { [weak self] in
            await sleep(wait)
            guard !Task.isCancelled, let self else { return }
            self.aimTask = nil
            guard let held = self.heldAim, self.room?.screen == true else { return }
            self.heldAim = nil
            self.aimSentAt = self.clock()
            self.send(.aim(seat: held.seat, aim: held.aim))
        }
    }

    /// An aim is waiting for the end of the 120 ms (tests).
    var hasHeldAim: Bool { heldAim != nil }

    /// The aim as it may be sent: a draft loses its empty sets; nil when it still breaks the
    /// contract's limits (60 sets, 1 to 13 pieces a set, ids 0 to 105, none twice).
    private static func trimmed(_ aim: GameAim) -> GameAim? {
        guard case .table(let all) = aim else { return aim }
        let sets = all.filter { !$0.isEmpty }
        guard sets.count <= 60, sets.allSatisfy({ $0.count <= 13 }) else { return nil }
        let ids = sets.flatMap { $0 }
        guard ids.allSatisfy({ (0...105).contains($0) }), Set(ids).count == ids.count else { return nil }
        return .table(sets)
    }

    // MARK: nudges

    /// The Nudge button for `seat`, or nil when there's none: the server offers this phone a nudge
    /// for exactly that seat (a person on another phone, on the move mid-round).
    public func nudgeButton(for seat: Seat) -> NudgeButton? {
        guard !isScreen, let room, room.liveTurn == seat,
              room.seats.indices.contains(seat), room.seats[seat].kind == .human, !room.seats[seat].yours,
              let nudge = room.nudge, nudge.seat == seat
        else { return nil }
        if nudgePending == seat { return .sending }
        if nudge.sent { return .sent }
        if let ready = nudgeReadyAt, ready > clock() { return .wait(until: ready) }
        return .ready
    }

    /// Nudges the person in `seat`. Returns false, sending nothing, unless its button is `.ready`.
    @discardableResult public func nudge(seat: Seat) -> Bool {
        guard nudgeButton(for: seat) == .ready else { return false }
        nudgePending = seat
        callSocket(inOrder: true) { [weak self] socket in
            do {
                try await socket.send(.nudge(seat: seat))
            } catch {
                if self?.nudgePending == seat { self?.nudgePending = nil }
            }
        }
        return true
    }

    // MARK: retiring a stalled seat

    /// True when this phone may retire `seat` now: the server offers it (a person on another
    /// phone, on the move mid-round) and the move has waited out its days.
    public func canRetire(seat: Seat) -> Bool {
        guard !isScreen, let room, room.liveTurn == seat,
              room.seats.indices.contains(seat), room.seats[seat].kind == .human, !room.seats[seat].yours,
              room.retire?.seat == seat, let ready = retireReadyAt
        else { return false }
        return ready <= clock()
    }

    /// Forfeits `seat` for its holder. Returns false, sending nothing, unless `canRetire(seat:)`.
    /// The server answers with the seat's `forfeited` event, like a forfeit of their own.
    @discardableResult public func retire(seat: Seat) -> Bool {
        guard canRetire(seat: seat) else { return false }
        send(.retire(seat: seat))
        return true
    }

    private func applyNudgeSent(seat: Seat) {
        if nudgePending == seat { nudgePending = nil }
        guard room?.nudge?.seat == seat else { return }
        room?.nudge?.sent = true
    }

    private func applyNudged(seat: Seat, from: Seat) {
        guard let room, room.seats.indices.contains(seat), room.seats[seat].yours else { return }
        nudgeNotice = NudgeNotice(seat: seat, from: from, serial: (nudgeNotice?.serial ?? 0) + 1)
    }

    /// The errors a refused nudge comes back with.
    private static let nudgeRefusals: Set<ErrorCode> = [.tooSoon, .notTheirTurn, .badSeat, .notSeated, .notPlaying, .badMessage]

    // MARK: pass and play

    /// The hold on the curtain finished: that seat's hand shows, for this turn only.
    public func completeHold() {
        var next = pass
        next.completeHold()
        setPass(next)
    }

    /// Puts the curtain up for one of this phone's seats outside its turn.
    public func peek(_ seat: Seat) {
        var next = pass
        next.peek(seat)
        setPass(next)
    }

    /// Back to the table with no hand shown (a peek put away).
    public func hidePass() {
        var next = pass
        next.hide()
        setPass(next)
    }

    private func setPass(_ next: PassAndPlay) {
        if next != pass { pass = next }
    }

    // MARK: reducer

    public func handle(_ event: SocketEvent) {
        switch event {
        case .connecting:
            break
        case .connected:
            connected = true
            connections += 1
            if linkQuality != .good { linkQuality = .good }
        case .disconnected:
            connected = false  // keep actionInFlight: the reconnect snapshot clears it (or resends it)
        case .link(let quality):
            if linkQuality != quality { linkQuality = quality }
        case .notFound:
            connected = false
            if !isTerminal { phase = .notFound }
        case .locked:
            connected = false
            if !isTerminal { phase = .locked }
        case .closed:
            connected = false
            if !isTerminal { phase = .closed }
        case .refused(let why):
            connected = false
            if !isTerminal {
                refusal = why
                phase = .needsUpdate
            }
        case .forbidden(let why):
            connected = false
            if !isTerminal { phase = why == .removed ? .removed : .notNear }
        case .message(let message):
            guard !isTerminal else { return }
            apply(message)
        }
    }

    private var isTerminal: Bool {
        switch phase {
        case .closed, .notFound, .locked, .needsUpdate, .notNear, .removed: true
        default: false
        }
    }

    private func apply(_ message: ServerMessage) {
        switch message {
        case .snapshot(let version, let seq, let room):
            guard version == PounceKit.protocolVersion else { return needsUpdate() }
            applySnapshot(seq: seq, room: room)
        case .unsupportedProtocol:
            needsUpdate()
        case .event(let seq, let event):
            applyEvent(seq: seq, event: event)
        case .moveCode(let seat, let code):
            moveCode = MoveCode(seat: seat, code: code)
        case .error(let code):
            applyError(code)
        case .streak(let pair, let person, let view):
            onStreak?(pair, person, view)
        case .rematch(let code):
            rematch = code
        case .link(let seats):
            applyLinks(seats)
        case .nudgeSent(let seat):
            applyNudgeSent(seat: seat)
        case .nudged(let seat, let from):
            applyNudged(seat: seat, from: from)
        case .aim(let seat, let aim):
            aims[seat] = aim
        case .ink(_, let turn, let ops):
            // Only this turn's: a relay that crossed a turn change is dropped.
            guard room?.purrtrait.map({ $0.turn == turn && $0.phase != .over }) ?? false else { return }
            ink.relay(turn: turn, ops: ops)
        case .inkSync(let turn, let ops):
            guard room?.purrtrait?.turn == turn else { return }
            ink.sync(turn: turn, ops: ops)
        case .inkResend(let turn):
            guard room?.purrtrait?.turn == turn else { return }
            ink.resend(turn: turn)
        case .tumble(let live):
            onTumble?(live)
        case .pong:
            break
        }
    }

    /// Folded into the room as is: not a state change, so no seq (the next snapshot agrees).
    private func applyLinks(_ links: [SeatLink?]) {
        guard var next = room else { return }
        for i in next.seats.indices {
            next.seats[i].link = links.indices.contains(i) ? links[i] : nil
        }
        guard next != room else { return }
        room = next
        continuation.yield(.link)
    }

    private func needsUpdate() {
        phase = .needsUpdate
        callSocket { await $0.stop() }
    }

    private func applySnapshot(seq: Int, room new: RoomView) {
        let previous = room?.status
        room = new
        if let code = new.rematch, rematch != code { rematch = code }
        let readyAt = new.nudge.map { clock().addingTimeInterval(Double($0.wait) / 1000) }
        if readyAt != nudgeReadyAt { nudgeReadyAt = readyAt }
        let retireAt = new.retire.map { clock().addingTimeInterval(Double($0.wait) / 1000) }
        if retireAt != retireReadyAt { retireReadyAt = retireAt }
        // The move went on (or the nudge's answer is already in): nothing is waiting any more.
        if let pending = nudgePending, new.nudge?.seat != pending || new.nudge?.sent == true { nudgePending = nil }
        lastSeq = seq
        settledSeq = seq
        // A new Purrtrait turn (or none) drops the last one's drawing, here and on the easel.
        ink.follow(turn: new.purrtrait.flatMap { $0.phase == .over ? nil : $0.turn })
        settlePending(new)
        noteTurn()
        if phase != .stalled {
            switch new.status {
            case .lobby: phase = .lobby
            case .playing: phase = .playing
            case .over: phase = .over
            }
        }
        if previous == .lobby && new.status == .playing {
            continuation.yield(.versusIntro)
        }
        continuation.yield(.reconcile)
    }

    /// Releases the lock, unless a pending move isn't in this snapshot's acks yet: then it waits
    /// (its own snapshot or error is coming), or goes again if it was sent on an older connection.
    private func settlePending(_ new: RoomView) {
        guard var pending = pendingMove else {
            actionInFlight = false
            return
        }
        guard let link = new.link, !link.acks.contains(pending.id) else {
            pendingMove = nil
            actionInFlight = false
            return
        }
        guard pending.connection < connections else { return }
        pending.connection = connections
        pendingMove = pending
        let message = pending.move.message(seat: pending.seat, id: pending.id)
        callSocket(inOrder: true) { socket in try? await socket.send(message) }
    }

    private func applyEvent(seq: Int, event: RoomEvent) {
        guard lastSeq >= 0, seq > lastSeq else { return }  // before any snapshot, or already covered
        guard seq == lastSeq + 1 else {
            callSocket { await $0.reconnectNow() }  // gap: the server never replays
            return
        }
        lastSeq = seq
        switch event {
        case .presence(let seat, let presence):
            if let room, room.seats.indices.contains(seat) {
                self.room?.seats[seat].presence = presence
            }
            if settledSeq == seq - 1 { settledSeq = seq }
            noteTurn()
            continuation.yield(.presence(seat: seat, presence: presence))
        case .game(let game):
            switch game {
            case .turn(let seat):
                room?.game?.turn = seat
                room?.game?.step = .draw
            case .roundOver:
                room?.game?.status = .roundOver
            case .gameOver:
                room?.game?.status = .gameOver
            case .forfeited(let seat):
                forfeitNotice = ForfeitNotice(seat: seat, serial: (forfeitNotice?.serial ?? 0) + 1)
            default:
                break  // the snapshot that follows this action carries the rest
            }
            noteTurn()
            // actionInFlight stays: that snapshot releases it.
            continuation.yield(.game(game, seq: seq))
        case .tiles(let event):
            // As for Cat Tower: only the turn and the status are folded in, for timing.
            switch event {
            case .turn(let seat):
                room?.tiles?.turn = seat
            case .gameOver:
                room?.tiles?.status = .gameOver
            case .forfeited(let seat):
                forfeitNotice = ForfeitNotice(seat: seat, serial: (forfeitNotice?.serial ?? 0) + 1)
            default:
                break  // the snapshot that follows this action carries the rest
            }
            noteTurn()
            continuation.yield(.tiles(event, seq: seq))
        case .birdwatch(let event):
            // As for the other games: the turn and the status are folded in, for timing.
            switch event {
            case .turn(let seat):
                room?.birdwatch?.turn = seat
            case .gameOver:
                room?.birdwatch?.status = .over
                room?.birdwatch?.turn = nil
            case .handOver:
                room?.birdwatch?.turn = nil
            default:
                break  // the snapshot that follows this action carries the rest
            }
            noteTurn()
            continuation.yield(.birdwatch(event, seq: seq))
        case .purrtrait(let event):
            // As for the other games: the drawer and the phase are folded in, for timing.
            switch event {
            case .turn(let drawer, let round):
                room?.purrtrait?.drawer = drawer
                room?.purrtrait?.round = round
                room?.purrtrait?.phase = .choosing
            case .chosen(_, let group, let level):
                // The phase waits for the snapshot that brings the drawer's device its word, so
                // the drawer's screen never shows "watch" for a moment between the two.
                room?.purrtrait?.group = group
                room?.purrtrait?.level = level
            case .guessed, .missed:
                room?.purrtrait?.phase = .reveal
            case .over(let winners, _):
                room?.purrtrait?.phase = .over
                room?.purrtrait?.winners = winners
            case .unknown:
                break
            }
            noteTurn()
            continuation.yield(.purrtrait(event, seq: seq))
        case .houseCat(let seat):
            // The snapshot that follows says the seat is a House Cat's now.
            houseCatNotice = ForfeitNotice(seat: seat, serial: (houseCatNotice?.serial ?? 0) + 1)
            noteTurn()
        case .look(let seat, let look):
            // Folded in whole, like presence: the snapshot that follows says the same.
            room?.look = look
            if settledSeq == seq - 1 { settledSeq = seq }
            lookChange = LookChange(seat: seat, look: look, serial: (lookChange?.serial ?? 0) + 1)
        }
    }

    /// After every room applied: the turn epoch, then pass-and-play for that room.
    private func noteTurn() {
        guard let room else { return }
        epochs.observe(room)
        if turnEpoch != epochs.value {
            turnEpoch = epochs.value
            if !aims.isEmpty { aims = [:] }
        }
        var next = pass
        next.update(TableModel(room: room), epoch: epochs.value)
        setPass(next)
    }

    private func applyError(_ code: ErrorCode) {
        lastError = code
        if code == .passRequired {
            passRequiredSerial += 1
        }
        if code == .roomClosed {
            phase = .closed
            callSocket { await $0.stop() }
        } else if code == .botStalled {
            phase = .stalled
        } else if code == .removed || code == .notNear {
            // Purrtrait: the host removed this device (its sockets close next), or the key was old.
            phase = code == .removed ? .removed : .notNear
            connected = false
            callSocket { await $0.stop() }
        } else if code == .easelFull {
            // Ink isn't a move: no lock to release, the drawer's screen offers Clear.
            easelFull = ForfeitNotice(seat: room?.purrtrait?.drawer ?? 0, serial: (easelFull?.serial ?? 0) + 1)
        } else if actionInFlight {
            actionInFlight = false
            pendingMove = nil
            continuation.yield(.rejected(code))
        } else if nudgePending != nil, Self.nudgeRefusals.contains(code) {
            // Refused (too soon, the move went on): the next snapshot says how things stand.
            nudgePending = nil
        } else {
            continuation.yield(.lobbyNope(code))
        }
    }

    // MARK: socket calls

    /// Runs a socket call off the synchronous reducer, tracked until it finishes.
    /// `inOrder` calls (sends) run one at a time in call order; the others
    /// (`stop`, `reconnectNow`) start at once.
    private func callSocket(
        inOrder: Bool = false, _ body: @escaping @MainActor (any RoomSocketing) async -> Void
    ) {
        let id = nextTaskID
        nextTaskID += 1
        let socket = self.socket
        let previous = inOrder ? lastSend : nil
        let task = Task { [weak self] in
            await previous?.value
            await body(socket)
            self?.socketTasks[id] = nil
        }
        socketTasks[id] = task
        if inOrder { lastSend = task }
    }

    /// Waits until every socket call made so far (and any they lead to) has finished.
    func settle() async {
        while let task = socketTasks.values.first {
            await task.value
        }
    }
}
