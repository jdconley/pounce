import PounceKit
import StoreKit
import SwiftUI

/// The room route. Makes sure the app model holds the live session for `code` (one socket for
/// the whole screen: `RoomSession` owns the `RoomSocket` + `RoomStore`, presence, reconnects and
/// the auto-claim), then shows lobby, table or a state card for the store's phase.
struct RoomContainer: View {
    @Environment(AppModel.self) private var model
    let code: String
    let intent: RoomIntent

    var body: some View {
        Group {
            if let session = model.room, session.code == code {
                TableScreen(session: session)
            } else {
                ConnectingView()
            }
        }
        .task(id: code) { model.ensureRoom(code: code, intent: intent) }
    }
}

/// Lobby ↔ table ↔ state cards for one session, plus the reconnecting yarn in a corner.
struct TableScreen: View {
    @Environment(AppModel.self) private var model
    let session: RoomSession

    private var store: RoomStore { session.store }

    private enum Screen: Equatable {
        case connecting, lobby, table, state(StateCard.Kind)
        /// The game goes on (or ended) without this phone: said in words (`NotPlayingCard`).
        case notPlaying(NotPlayingCard.Reason)
        /// A seat is being moved here from another phone, which holds no seat yet.
        case moveClaim(String, refused: Bool)
    }

    private var screen: Screen {
        #if DEBUG
        // `-show-notplaying <out|started|over>` (screenshots): that card over any demo room.
        let args = CommandLine.arguments
        if let i = args.firstIndex(of: "-show-notplaying"), let reason = args[safe: i + 1].flatMap(NotPlayingCard.Reason.init),
           store.room != nil {
            return .notPlaying(reason)
        }
        #endif
        switch store.phase {
        case .connecting:
            return session.offline ? .state(.offline) : .connecting
        case .lobby, .playing, .over:
            let seated = !(session.model?.mySeats.isEmpty ?? true)
            if !seated, let move = session.move {
                switch move {
                case .claiming(let code): return .moveClaim(code, refused: false)
                case .refused(_, .tooManyAttempts): return .state(.locked)
                case .refused(let code, _): return .moveClaim(code, refused: true)
                }
            }
            if store.phase == .lobby { return .lobby }
            // Every seat of this phone forfeited while the others play on (§5.13).
            if session.model?.isOutForMe == true { return .notPlaying(.out) }
            // No spectating in M1: a game this phone isn't in says so, and why.
            return seated ? .table : .notPlaying(store.phase == .over ? .over : .started)
        case .stalled:
            return .state(.stalled)
        case .closed:
            return .state(.closed)
        case .notFound:
            // A bad code bounces to Join; a known table that 404'd closed.
            return session.goneMeaning == .badCode ? .connecting : .state(.closed)
        case .locked:
            // Too many wrong room codes from this phone or its network.
            return .state(.locked)
        case .notNear:
            // Purrtrait: an old QR, a stale typed code, or a plain room code.
            return .state(.notNear)
        case .removed:
            return .state(.removed)
        case .needsUpdate:
            return .state(.update)
        }
    }

    /// This phone's connection once the room is on screen; a drop shows only after a second
    /// (a resume from the background reconnects faster than that).
    @State private var shownConnection: RoomStore.Connection = .good

    private var connection: RoomStore.Connection {
        switch screen {
        case .lobby, .table: store.connection
        default: .good
        }
    }

    var body: some View {
        ZStack(alignment: .top) {
            content
                .transition(.opacity.combined(with: .scale(scale: 0.96)))
            // The table draws its own, on its own layer (`TableLayer.connection`).
            if shownConnection != .good, screen == .lobby {
                ConnectionPill(connection: shownConnection)
                    .padding(.top, 8)
                    .transition(.move(edge: .top).combined(with: .opacity))
                    .zIndex(1)
            }
        }
        .animation(.spring(duration: 0.4, bounce: 0.25).paced, value: screen)
        // The screen stays on while this table's game is played (`KeepAwake`), and sleeps again
        // once people leave it or the game is over.
        .onChange(of: KeepAwake.phone(atTable: screen == .table, status: store.room?.status), initial: true) { _, on in
            IdleTimer.keepAwake(on, for: session.code)
        }
        .onDisappear { IdleTimer.keepAwake(false, for: session.code) }
        .animation(.spring(duration: 0.35, bounce: 0.3).paced, value: shownConnection)
        .task(id: connection) {
            if connection == .reconnecting, shownConnection == .good {
                try? await Task.sleep(for: .seconds(1))
                guard !Task.isCancelled else { return }
            }
            if connection != shownConnection, connection != .good {
                UIAccessibility.post(
                    notification: .announcement,
                    argument: connection == .weak ? LinkWords.weak() : LinkWords.reconnecting())
            }
            shownConnection = connection
        }
        // Show on TV: from the lobby's button, or a TV's link opened at (or on the way to) this
        // table. Up over the lobby or the table only, so a link waits for the table to arrive.
        .sheet(item: tvSheet(shownTV)) { request in
            ShowOnTVSheet(code: request.code, start: request.key) {
                // Only this request's sheet: a newer one stays.
                if model.tvSheet?.id == request.id { model.tvSheet = nil }
            }
                .environment(model)
                .presentationDetents([.large])
                .presentationDragIndicator(.visible)
                .presentationBackground(Palette.night)
        }
        #if DEBUG
        // `-show-tv` (screenshots): Show on TV over the lobby or the table.
        .task {
            guard CommandLine.arguments.contains("-show-tv") else { return }
            try? await Task.sleep(for: .milliseconds(1200))
            model.showOnTV(code: session.code)
        }
        #endif
        .onChange(of: session.model?.mySeats ?? []) { before, after in
            // This phone's last seat left while it held a move code: the move went through
            // (spec §5.11). Home, not the "full" card. The menu sheet is gone with the table.
            guard !before.isEmpty, after.isEmpty, store.moveCode != nil else { return }
            Haptics.shared.success()
            Sound.shared.play(ArtName.Sound.sfxSparkle)
            model.goHome()
        }
        .onChange(of: session.model?.isOutForMe) { was, out in
            // This phone's last seat here just forfeited and the game goes on without it (§5.13):
            // Home. Opening the table later shows the `.out` card instead (no room yet, then out,
            // is not a forfeit).
            guard was == false, out == true else { return }
            model.goHome()
        }
        .onChange(of: store.passRequiredSerial) { _, serial in
            guard serial > 0 else { return }
            model.presentPassGate()
        }
    }

    /// The Show on TV request for this table, while its lobby or table is up. Read in `body`, so a
    /// new request redraws the screen (the sheet's binding alone isn't watched).
    private var shownTV: TVSheetRequest? {
        guard let request = model.tvSheet, request.code == session.code, screen == .lobby || screen == .table
        else { return nil }
        return request
    }

    private func tvSheet(_ shown: TVSheetRequest?) -> Binding<TVSheetRequest?> {
        Binding(get: { shown }, set: { if $0 == nil { model.tvSheet = nil } })
    }

    @ViewBuilder private var content: some View {
        switch screen {
        case .connecting:
            ConnectingView()
        case .lobby:
            if store.room?.isPurrtrait == true {
                PurrLobbyView(session: session, interactive: store.connected)
            } else {
                LobbyView(session: session, interactive: store.connected)
            }
        case .table:
            // No touches while the socket is down. Not `allowsHitTesting(false)`: that rehosts the
            // SpriteKit view with no safe area, and the whole table jumps under the status bar.
            stage
                .overlay {
                    if !store.connected {
                        Color.clear
                            .contentShape(Rectangle())
                            .ignoresSafeArea()
                            .accessibilityHidden(true)
                    }
                }
        case .state(.update):
            // The server said why (the game, or the app's age), and what to do about it.
            TableUpdateView(session: session)
        case .state(let kind):
            StateCard(kind: kind, onRetry: kind == .offline ? { session.retry() } : nil) {
                model.goHome()
            }
        case .notPlaying(let reason):
            NotPlayingCard(
                reason: reason, tableName: store.room?.title ?? TableName.fallback(code: session.code)
            ) { model.goHome() }
        case .moveClaim(let code, let refused):
            MoveClaimView(moveCode: code, refused: refused) { model.goHome() }
        }
    }
}

extension TableScreen {
    /// The table for the game the room plays: the tile game's (tile game spec §9.4), or Cat Tower's.
    @ViewBuilder fileprivate var stage: some View {
        if session.store.room?.isTumble == true {
            TumbleStage(session: session, connection: shownConnection)
        } else if session.store.room?.isPurrtrait == true {
            PurrStage(session: session, connection: shownConnection)
        } else if session.store.room?.isBirdwatch == true {
            BirdStage(session: session, connection: shownConnection)
        } else if session.store.room?.isTiles == true {
            TilesStage(session: session, connection: shownConnection)
            #if DEBUG
                .overlay { if CommandLine.arguments.contains("-tiles-sheet") { TilesPieceSheet() } }
            #endif
        } else {
            TableStage(session: session, connection: shownConnection)
        }
    }
}

/// Before the first snapshot: the room backdrop and a big spinning yarn.
struct ConnectingView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        ZStack {
            RoomBackground()
            YarnIndicator()
                .scaleEffect(1.8)
        }
        .overlay(alignment: .topLeading) {
            CornerHomeButton { model.goHome() }
                .padding(.leading, 16)
                .padding(.top, 4)
                .accessibilityIdentifier("room.home")
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("screen-connecting")
    }
}

/// The table stage's layers, bottom to top (its `zIndex` values). A view with no `zIndex` sits at
/// 0 with the SpriteKit table, under every named layer, so each overlay names its own. Sheets (the
/// paw menu and its look tray) are presented over the whole stage and need no layer.
enum TableLayer {
    /// On a table a TV shows: the Cards/Table switch, and on Cards the status line and the action
    /// row (`CardsChrome`).
    static let controls: Double = 1
    /// The scoreboard and its phase ladder (tap the tower), or a player's card (tap their cat).
    static let scoreboard: Double = 2
    /// This phone's connection pill, just under the top bar.
    static let connection: Double = 3
    static let turnCue: Double = 4
    static let coach: Double = 5
    static let lookPill: Double = 6
    /// Why a move didn't go, and the discard's Undo: over the coach, under the curtain.
    static let note: Double = 7
    static let curtain: Double = 10
    static let priming: Double = 15
    static let gameOver: Double = 20
}

/// The SpriteKit table for one session. Owns the scene (made once, kept across redraws) and shows
/// pass-and-play (spec §5.9) as the store decides it (`RoomStore.pass`, updated with every room
/// the store applies). The curtain is read from the store in `body`, never from state an
/// `onChange` keeps: SwiftUI runs an `onChange` action at most once per frame and drops a second
/// change in the same frame, which once left a seat's turn face down with no curtain. Room and
/// reveal changes reconcile the scene with the store's `revealed` seat and turn epoch (the scene
/// also hides a stale reveal by itself, and redraws from the store after every action). Over it:
/// the first-game coach's tips (`CoachMark`), the scoreboard (tap the tower), the local cats row
/// on a multi-seat phone, the pass-and-play curtain and, once the scene has played the win, the
/// game-over overlay. Under all of those, the turn cue (`TurnCueView`): "Your turn" when a hand
/// of this phone is up (after its curtain); nothing for anyone else's turn.
///
/// Privacy: on a multi-seat phone the curtain covers the table whenever `RoomStore.pass` says so,
/// and stays up after the hold until the scene reports that seat's hand is actually face up
/// (a reveal can wait for an animating event). While it is up the table takes no touches and
/// VoiceOver skips it. The scene itself never builds faces for an unrevealed seat. Outside
/// play (round over, game over) there is no curtain and no peeking: the celebration plays on
/// the table with every hand face down.
private struct TableStage: View {
    @Environment(AppModel.self) private var model
    @Environment(Settings.self) private var settings
    let session: RoomSession
    /// This phone's connection as the screen shows it (`TableScreen`: a drop waits a second).
    let connection: RoomStore.Connection
    @State private var scene: TableScene?
    /// What the scene's callbacks set (see `StageEvents`).
    @State private var events = StageEvents()
    /// The push priming screen is up (spec §10).
    @State private var priming = false
    @State private var primingChecked = false
    /// The first-game tips for whoever's hand is face up (each person's first games).
    @State private var coach = Coach()
    /// The app went to the background: back on this phone's turn, the turn cue plays again.
    @State private var backgrounded = false
    /// The game over screen's Play again (§10.4).
    @State private var playAgain = PlayAgain()
    @State private var againTick = 0
    /// The look pill floating down after someone changed the table (§9.4).
    @State private var lookPill: RoomStore.LookChange?
    /// "Mia forfeited" floating down (§5.13).
    @State private var forfeitPill: RoomStore.ForfeitNotice?
    @State private var nudgePill: RoomStore.NudgeNotice?
    /// Why the last refused move didn't go, for a moment (`MoveNoteView`).
    @State private var moveNote: MoveNoteShown?
    /// How the scene draws a table a TV shows (measured by `CardsChrome`); nil without a TV.
    @State private var tvFrame: TVFrame?
    /// The group picked from the hit list on Cards (it glows on the TV), and the seat that aimed.
    @State private var picked: HitTarget?
    @State private var aimSeat: Seat?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    /// The system's App Store rating sheet (`RatingPrompt` decides when).
    @Environment(\.requestReview) private var requestReview

    private var table: TableModel? { session.store.room.map(TableModel.init(room:)) }
    private var pass: PassAndPlay { session.store.pass }

    /// The whole table, or just this phone's cards while a TV shows it (spec §3).
    private var shown: TableShown {
        TableShown.of(
            screen: session.store.room?.screen, seated: !(table?.mySeats.isEmpty ?? true),
            choice: model.tableViews.view(code: session.code))
    }

    /// The status line on Cards: whose turn it is.
    private var status: (text: String, mine: Bool)? {
        guard let table, let game = table.game, table.room.status == .playing else { return nil }
        if game.status == .roundOver {
            return (String(localized: "Round over", comment: "Status line on Cards: the round ended"), false)
        }
        guard game.status == .playing else { return nil }
        return StatusLine.turn(
            name: SeatInfo.name(table.room, game.turn), mine: table.mySeats.contains(game.turn), shared: table.isMultiSeat)
    }

    /// How far below the safe top the table's own top bar starts (the switch's band; on Cards, the
    /// status line too): the floating pills keep under it.
    private var chromeTop: CGFloat {
        switch tvFrame {
        case .table(let band): band
        case .cards(let chrome): max(chrome.switchBand, TableLayout.buttonHit) + chrome.status
        case nil: 0
        }
    }

    /// A pill's distance from the safe top: under the bar, or on Cards under the status line.
    private func pillTop(_ standard: CGFloat) -> CGFloat {
        if case .cards = tvFrame { return chromeTop + 8 }
        return standard + chromeTop
    }

    /// The seat the curtain is up for: a curtain waiting for its hold, or a hold that is done
    /// while the scene hasn't shown that hand yet. Never on a one-seat phone.
    private var curtainSeat: Seat? {
        guard events.winners == nil, let table, table.isMultiSeat, table.game?.status == .playing else { return nil }
        switch pass.state {
        case .none: return nil
        case .curtain(let seat): return seat
        case .revealed(let seat): return events.shown == seat ? nil : seat
        }
    }

    /// Looking at a hand outside its turn: the curtain was opened from the local cats row.
    private var peeking: Bool {
        guard let table, table.isMultiSeat, !table.isMyTurn, table.game?.status == .playing else { return false }
        if case .none = pass.state { return false }
        return true
    }

    /// My seats along the bottom on a multi-seat phone while no seat of mine is playing and
    /// nothing is shown: tap one to peek at that hand.
    private var localCats: [(seat: Seat, person: Person)] {
        guard events.winners == nil, let table, table.myActiveSeats.count > 1, !table.isMyTurn, case .none = pass.state,
              table.room.status == .playing, table.game?.status == .playing else { return [] }
        return table.myActiveSeats.compactMap { seat in
            table.room.seats[safe: seat]?.person.map { (seat, $0) }
        }
    }

    /// The table as the coach should see it: nothing while tips are off, or while the curtain, the
    /// scoreboard, the menu, the push priming or the game over is up.
    private var coachView: TableCoach? {
        // On Cards the rules coach has nothing to point at (the table is on the TV).
        guard model.tipsEnabled, shown != .cards, curtainSeat == nil, events.scoreboard == nil, events.player == nil, events.winners == nil,
              !priming, !events.menuOpen else { return nil }
        return events.coach
    }

    /// The turn cue as it should show now: nothing while the curtain, the scoreboard, a player's
    /// card, the menu, the push priming or the game over is up (it plays once they are gone).
    private var turnCue: TurnCue? {
        guard curtainSeat == nil, events.scoreboard == nil, events.player == nil, events.winners == nil, !priming,
              !events.menuOpen else { return nil }
        return events.turnCue
    }

    /// The connection pill as it should show now: like the turn cue, never over the curtain, the
    /// scoreboard, a player's card, the menu, the push priming or the game over.
    private var connectionPill: RoomStore.Connection? {
        guard connection != .good, curtainSeat == nil, events.scoreboard == nil, events.player == nil,
              events.winners == nil, !priming, !events.menuOpen else { return nil }
        return connection
    }

    /// The rating ask could go up: the game over screen is on after a game that ended here, the
    /// app is in front, and nothing is over the screen or about to replace it (the paw menu, one
    /// of the app's cards, a Play again on its way). Never in a demo, a UI test or a screenshot
    /// run. `RatingPrompt` has the rest of the rules.
    private var ratingMoment: Bool {
        guard !AppModel.stagedRun, events.winners != nil, events.sawGameEnd, scenePhase == .active,
              !events.menuOpen, !model.overlayShown else { return false }
        return againState == nil || againState == .ask
    }

    var body: some View {
        // Split in two so the compiler type-checks each chain in reasonable time.
        tvAndMenu(stage)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("screen-table")
    }

    /// The table and its overlays, with what they react to.
    @ViewBuilder private var stage: some View {
        let covered = curtainSeat != nil
        ZStack {
            if let scene {
                TableView(scene: scene, covered: covered)
                    .ignoresSafeArea()
                    .accessibilityHidden(covered)
                    .allowsHitTesting(!covered)
            } else {
                RoomBackground()
            }
            if !localCats.isEmpty {
                LocalCatsRow(
                    cats: localCats, tv: tvFrame,
                    // On Cards with no hand up there are no trays: the cats sit on the action row's line.
                    trays: events.controller.frames.map { $0.trays.height > 0 ? $0.trays : $0.actionRow }
                ) { seat in
                    session.store.peek(seat)
                    sync()
                }
                .transition(.opacity.combined(with: .scale(scale: 0.8, anchor: .bottom)))
            }
            if let pill = lookPill, let seat = table?.room.seats[safe: pill.seat] {
                VStack {
                    LookPill(cat: SeatInfo.catIndex(seat), art: lookArt(pill), isBack: lookIsBack(pill))
                        .padding(.top, pillTop(70))
                    Spacer()
                }
                .transition(.move(edge: .top).combined(with: .opacity))
                .allowsHitTesting(false)
                .zIndex(TableLayer.lookPill)
            }
            if let pill = nudgePill, let table, let from = table.room.seats[safe: pill.from] {
                VStack {
                    // Under the top bar's cats and name tags, like the forfeit pill.
                    NudgePill(name: SeatInfo.name(table.room, pill.from), cat: SeatInfo.catIndex(from))
                        .padding(.top, pillTop(horizontalSizeClass == .regular ? 236 : 136))
                    Spacer()
                }
                .transition(.move(edge: .top).combined(with: .opacity))
                .allowsHitTesting(false)
                .zIndex(TableLayer.lookPill)
            }
            if let pill = forfeitPill, let table, !table.mySeats.contains(pill.seat) || table.isMultiSeat {
                VStack {
                    // Under the top bar's name tags and the "Forfeited" tag it brings.
                    ForfeitPill(name: SeatInfo.name(table.room, pill.seat), cat: SeatInfo.catIndex(table.room.seats[safe: pill.seat]))
                        .padding(.top, pillTop(horizontalSizeClass == .regular ? 236 : 136))
                    Spacer()
                }
                .transition(.move(edge: .top).combined(with: .opacity))
                .allowsHitTesting(false)
                .zIndex(TableLayer.lookPill)
            }
            if let shown = moveNote, curtainSeat == nil, events.winners == nil, events.scoreboard == nil, events.player == nil {
                MoveNoteView(text: noteText(shown.note), tv: tvFrame, actionRow: events.controller.frames?.note)
                    .id(shown.serial)
                    .transition(.scale(scale: 0.85, anchor: .bottom).combined(with: .opacity))
                    .zIndex(TableLayer.note)
            }
            if let ask = events.ask, curtainSeat == nil, events.winners == nil {
                LayDownFirst { layDown in scene?.answerAsk(layDown: layDown) }
                    .id(ask.serial)
                    .transition(.opacity)
                    .zIndex(TableLayer.note)
            }
            if let offer = events.undo, curtainSeat == nil, events.winners == nil {
                UndoPill(offer: offer) { scene?.undoDiscard() }
                    .id(offer.serial)
                    .transition(.scale(scale: 0.6).combined(with: .opacity))
                    .zIndex(TableLayer.note)
            }
            probes
            if shown.hasSwitch {
                CardsChrome(
                    shown: shown, status: status, offer: events.controller, picked: picked,
                    onSwitch: pickView, onPick: pickTarget,
                    onHit: {
                        guard let hit = events.controller.hit, let target = picked else { return }
                        clearAim()
                        scene?.hitFromList(hit.card, target)
                    },
                    onCancel: clearAim,
                    onSkip: { seat in
                        guard let skip = events.controller.skip else { return }
                        scene?.skipFromList(skip.card, seat)
                    },
                    onLayDown: { scene?.layDownTapped() },
                    onFrame: { tvFrame = $0 })
                    .zIndex(TableLayer.controls)
            }
            if let shown = connectionPill {
                // Just under the top bar's cats and name tags, clear of the hand.
                VStack {
                    ConnectionPill(connection: shown)
                        .padding(.top, pillTop(horizontalSizeClass == .regular ? 196 : 104))
                    Spacer()
                }
                .transition(.move(edge: .top).combined(with: .opacity))
                .zIndex(TableLayer.connection)
            }
            if let cue = turnCue {
                TurnCueView(cue: cue, yield: coach.tip != nil && coachView != nil)
                    .transition(.opacity.combined(with: .scale(scale: 0.85)))
                    .zIndex(TableLayer.turnCue)
            }
            if let tip = coach.tip, let shown = coachView, shown.person.id == coach.person {
                CoachMark(
                    tip: tip, coach: shown,
                    onOK: {
                        coach.dismiss()
                        feedCoach(allowNew: false)
                    },
                    onOff: {
                        coach.turnOff()
                        feedCoach(allowNew: false)
                    })
                    .id(tip)
                    .transition(.scale(scale: 0.85).combined(with: .opacity))
                    .zIndex(TableLayer.coach)
            }
            if let board = events.scoreboard, events.winners == nil, board.game != nil {
                // The table as the scene drew it when the tower was tapped, not the store's
                // newer truth: no spoiling a round-over still animating.
                ScoreboardOverlay(model: board, focus: TableScene.bottomSeat(board, revealed: events.shown)) {
                    events.scoreboard = nil
                }
                    .transition(.opacity)
                    .zIndex(TableLayer.scoreboard)
            }
            if let tap = events.player, events.winners == nil, curtainSeat == nil,
               let card = PlayerCard.make(model: tap.model, seat: tap.seat, streaks: streakCandidates, reported: session.streakPairs) {
                // The table as the scene drew it when the cat was tapped, like the scoreboard.
                PlayerCardOverlay(
                    card: card, model: tap.model,
                    nudge: { [store = session.store] in store.nudgeButton(for: tap.seat) },
                    onNudge: { [store = session.store] in store.nudge(seat: tap.seat) },
                    canRetire: { [store = session.store] in store.canRetire(seat: tap.seat) },
                    onRetire: { [store = session.store] in
                        // The seat's `forfeited` event brings the pill; the card has nothing more to say.
                        store.retire(seat: tap.seat)
                        events.player = nil
                    },
                    safety: (api: model.api, code: session.code, me: model.people.owner?.id)
                ) { events.player = nil }
                    .transition(.opacity)
                    .zIndex(TableLayer.scoreboard)
            }
            if let seat = curtainSeat {
                // The container drops in and lifts away; a curtain for someone else swaps
                // inside it at once, so the table never shows between two curtains.
                ZStack {
                    PassCurtainView(person: person(seat)) {
                        session.store.completeHold()
                        sync()
                    }
                    // A new curtain (even for the same seat) starts the hold afresh.
                    .id(pass.curtains)
                    .transition(.identity)
                }
                .transition(curtainTransition)
                .zIndex(TableLayer.curtain)
                .overlay(alignment: .topLeading) {
                    if peeking {
                        // A peek the person didn't mean: back to the table, nothing shown.
                        CornerHomeButton(label: "Back to the table") {
                            session.store.hidePass()
                            sync()
                        }
                        .padding(.leading, 16)
                        .padding(.top, 4)
                        .accessibilityIdentifier("curtain.back")
                    }
                }
            }
            if priming, events.winners == nil {
                PushPrimingView(
                    person: primingPerson,
                    onAllow: {
                        priming = false
                        Task { await model.acceptPush() }
                    },
                    onNotNow: {
                        priming = false
                        model.declinePush()
                    })
                    .transition(.opacity)
                    .zIndex(TableLayer.priming)
            }
            if let winners = events.winners {
                GameOverView(
                    tableName: session.store.room?.title ?? TableName.fallback(code: session.code),
                    winners: people(winners),
                    standings: session.model.map(GameOverView.standings) ?? [],
                    endReason: session.model?.game?.endReason,
                    onHome: { model.goHome() },
                    onNewGame: { Task { await model.newGame() } },
                    again: againState,
                    onPlayAgain: tapPlayAgain)
                    .transition(.opacity)
                    .zIndex(TableLayer.gameOver)
            }
        }
        .animation(.easeOut(duration: 0.2).paced, value: events.scoreboard != nil)
        .animation(.easeOut(duration: 0.2).paced, value: events.player != nil)
        .animation(.easeOut(duration: 0.3).paced, value: events.winners)
        // A finished game: Home's Invite tip can come up next.
        .onChange(of: events.winners != nil) { _, over in if over { model.tips.note(.gameOver) } }
        .animation(.spring(duration: 0.45, bounce: 0.15).paced, value: curtainSeat)
        .animation(.easeOut(duration: 0.2).paced, value: localCats.map(\.seat))
        .animation(.easeOut(duration: 0.25).paced, value: priming)
        .animation(.spring(duration: 0.35, bounce: 0.3).paced, value: coach.tip)
        // Out of the way fast once the table is touched.
        .animation(.easeOut(duration: 0.15).paced, value: turnCue)
        .animation(.spring(duration: 0.35, bounce: 0.3).paced, value: connectionPill)
        .animation(.spring(duration: 0.3, bounce: 0.35).paced, value: moveNote)
        .animation(.spring(duration: 0.3, bounce: 0.35).paced, value: events.undo)
        .animation(.easeOut(duration: 0.15).paced, value: events.ask)
        .onChange(of: events.note) { _, note in
            guard let note else { return }
            moveNote = note
            UIAccessibility.post(notification: .announcement, argument: noteText(note.note))
        }
        // Gone after a moment (longer under VoiceOver's announcement is fine: it is only words).
        .task(id: moveNote) {
            guard moveNote != nil else { return }
            try? await Task.sleep(for: Pace.duration(.seconds(TableText.lingering(4))))
            guard !Task.isCancelled else { return }
            moveNote = nil
        }
        // Every card face is drawn off the main thread first (a moment, once a launch), so the
        // table never draws one in a frame, nor waits on the font cache while they are drawn.
        .task {
            await CardFaceFactory.shared.prewarm()
            guard !Task.isCancelled else { return }
            attach()
        }
        .onDisappear { session.detachTable() }
        .onChange(of: StageInput(room: session.store.room, pass: session.store.pass), initial: true) {
            // Can be skipped (at most one call per frame): the curtain doesn't depend on it, and
            // the scene redraws from the store after every action and hides a stale reveal itself.
            sync()
            checkPriming()
        }
        .onChange(of: coachView) { feedCoach(allowNew: false) }
        .onChange(of: session.store.lookChange) { _, change in
            guard let change else { return }
            Sound.shared.play(ArtName.Sound.sfxWhoosh, kind: .game)
            withAnimation(.spring(duration: 0.45, bounce: 0.4).paced) { lookPill = change }
            Task {
                try? await Task.sleep(for: Pace.duration(.seconds(2)))
                if lookPill == change { withAnimation(.easeIn(duration: 0.3).paced) { lookPill = nil } }
            }
        }
        .onChange(of: session.store.forfeitNotice) { _, notice in
            guard let notice else { return }
            Sound.shared.play(ArtName.Sound.sfxThud, volume: 0.7, kind: .game)
            withAnimation(.spring(duration: 0.45, bounce: 0.4).paced) { forfeitPill = notice }
            Task {
                try? await Task.sleep(for: Pace.duration(.seconds(3)))
                if forfeitPill == notice { withAnimation(.easeIn(duration: 0.3).paced) { forfeitPill = nil } }
            }
        }
        .onChange(of: session.store.nudgeNotice) { _, notice in
            // Someone nudged this phone's move: their cat taps at the top, a knock, and the "Your
            // turn" cue plays again a beat later (it brings its own sound).
            guard let notice else { return }
            Haptics.shared.turn()
            withAnimation(.spring(duration: 0.45, bounce: 0.45).paced) { nudgePill = notice }
            Task {
                try? await Task.sleep(for: Pace.duration(.milliseconds(600)))
                scene?.replayTurnCue()
                try? await Task.sleep(for: Pace.duration(.milliseconds(2400)))
                if nudgePill == notice { withAnimation(.easeIn(duration: 0.3).paced) { nudgePill = nil } }
            }
        }
        .onChange(of: session.store.rematch) { _, code in
            // The phone that asked goes to the new table; the others' pill now jumps there.
            if let code, let go = playAgain.arrived(code: code) { model.openRematch(code: go, from: session.code) }
        }
        .onChange(of: session.lobbyNope) {
            // A refused Play again (the server said no): it can be asked again.
            if playAgain.waiting { playAgain.refused() }
        }
        .onChange(of: events.winners) { _, winners in
            // A finished game on this phone, counted once per table (the rating ask's rules).
            if winners != nil, let table { model.noteGameOver(table, code: session.code) }
        }
        // The App Store rating sheet: once the game over screen has stopped moving and held
        // still a moment more, with nothing over it. Anything that comes up starts the wait again.
        .task(id: ratingMoment) {
            guard ratingMoment else { return }
            try? await Task.sleep(for: Pace.duration(.seconds(GameOverView.settles) + RatingPrompt.settleDelay))
            guard !Task.isCancelled, ratingMoment, !AppModel.presentingSomething, let table,
                  model.shouldAskForRating(table, sawItEnd: events.sawGameEnd) else { return }
            // Written down as asked now: the system may still decide not to show its sheet.
            model.noteRatingAsked()
            requestReview()
        }
        // A new tip waits until the table has held still for a moment (and the last tip is gone).
        .task(id: CoachWait(table: coachView, tip: coach.tip)) {
            try? await Task.sleep(for: Pace.duration(.milliseconds(900)))
            guard !Task.isCancelled else { return }
            feedCoach(allowNew: true)
        }
        .onChange(of: coach.tip) { _, tip in
            guard let tip, let shown = coachView else { return }
            Sound.shared.play(ArtName.Sound.sfxPop)
            let words = CoachCopy.words(tip, shown)
            UIAccessibility.post(notification: .announcement, argument: "\(words.title). \(words.body)")
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .background {
                backgrounded = true
                scene?.sendHeldDiscard()  // a discard waiting on its Undo goes now, not on return
            } else if phase == .active, backgrounded {
                backgrounded = false
                scene?.replayTurnCue()
            }
        }
        .onChange(of: model.tipsReplays) {
            coach.turnOn()
            feedCoach(allowNew: true)
        }
        // My own lay-down on Cards: the phone goes to Table, as if Table was tapped (and stays
        // there until Cards is). `TableView.afterLayDown` has the rule.
        .onChange(of: events.played) { _, played in
            guard let played, let table = session.model,
                  let next = TablePick.afterLayDown(played.event, mine: table.mySeats, showing: shown.hasSwitch ? (shown == .cards ? .cards : .table) : nil)
            else { return }
            withAnimation(.easeOut(duration: 0.15).paced) { model.tableViews.set(next, code: session.code) }
        }
        .onChange(of: events.tableTaps) {
            // Tapping away from a peeked hand hides it again.
            guard peeking, case .revealed = pass.state else { return }
            session.store.hidePass()
            sync()
        }
    }

    /// The TV's sheet, the paw menu, the Cards view's aim and the switch's tips.
    private func tvAndMenu(_ content: some View) -> some View {
        @Bindable var events = events
        return content
        // A TV's link opened over the table: its sheet, not the menu.
        .onChange(of: model.tvSheet?.id) { _, id in if id != nil { events.menuOpen = false } }
        .sheet(isPresented: $events.menuOpen) {
            TableMenuSheet(
                session: session,
                onHome: {
                    events.menuOpen = false
                    scene?.sendHeldDiscard()
                    model.goHome()
                },
                onScores: scene?.model?.game == nil ? nil : {
                    events.menuOpen = false
                    events.scoreboard = scene?.model
                },
                // A kitten can't forfeit: giving up a game someone else is in is a grown-up's call,
                // and there is no parent step on the kitten's own phone to ask for one.
                forfeitSeat: model.ageBand == .kitten ? nil : table?.forfeitSeat(shown: events.shown),
                onForfeit: { seat in
                    events.menuOpen = false
                    session.forfeit(seat: seat)
                },
                onClose: { events.menuOpen = false })
                .environment(model)
                .environment(settings)
        }
        .onChange(of: shown, initial: true) { _, shown in
            // (On Cards the game's sounds are the TV's: `AppModel.gameSoundsOnTV`.)
            if shown != .cards { clearAim() }
            if !shown.hasSwitch { tvFrame = nil }
        }
        .onChange(of: tvFrame) { _, frame in scene?.tv = frame }
        .onChange(of: events.controller) { old, offer in
            // The pick goes with its card (put down, swapped for another or played), and once its
            // group can't be hit any more (the turn over, a move in flight).
            guard let picked else { return }
            if offer.hit?.card != old.hit?.card || offer.hit?.choices.contains(where: { $0.target == picked }) != true { clearAim() }
        }
        .onDisappear { clearAim() }
        .tipHost(.table, paused: curtainSeat != nil || events.menuOpen || events.winners != nil || priming)
    }

    // MARK: a table a TV shows

    /// The switch was tapped: this table's pick, kept on this phone.
    private func pickView(_ view: TablePick) {
        model.tips.used("table.view")
        withAnimation(.easeOut(duration: 0.15).paced) { model.tableViews.set(view, code: session.code) }
    }

    /// A group picked from the hit list: it glows on the TV until Hit, Cancel or the turn moves on.
    private func pickTarget(_ target: HitTarget) {
        guard let hit = events.controller.hit else { return }
        picked = target
        aimSeat = hit.seat
        session.store.aim(seat: hit.seat, .target(seat: target.seat, group: target.group))
    }

    /// Drops the hit list's pick and, if this phone aimed, the glow on the TV.
    private func clearAim() {
        picked = nil
        guard let seat = aimSeat else { return }
        aimSeat = nil
        session.store.aim(seat: seat, nil)
    }

    /// The curtain drops in from above and lifts away like a stage curtain; with Reduce Motion
    /// it fades. Either way the hand under it is already face down when it arrives.
    private var curtainTransition: AnyTransition {
        reduceMotion ? .opacity : .move(edge: .top)
    }

    private func attach() {
        let scene = self.scene ?? TableScene(store: session.store)
        // The callbacks hold `events` weakly and never this view: its `@State` owns the scene,
        // so capturing the view would keep the scene alive after leaving the table.
        let events = events
        scene.onMenu = { [weak events] in events?.menuOpen = true }
        scene.onTower = { [weak events] drawn in events?.scoreboard = drawn }
        scene.onPlayer = { [weak events] drawn, seat in events?.player = PlayerTap(model: drawn, seat: seat) }
        scene.onSwipeHome = { [weak model, weak scene] in
            scene?.sendHeldDiscard()  // before the room closes, so the discard isn't lost
            model?.goHome()
        }
        scene.onGameOver = { [weak events, weak scene] seats in
            events?.sawGameEnd = scene?.celebration.playedGameOver ?? false
            events?.winners = seats
        }
        scene.onShownRevealed = { [weak events] seat in events?.shown = seat }
        scene.onTableTap = { [weak events] in events?.tableTaps += 1 }
        scene.onEvent = { [weak events] event in
            events?.played = PlayedEvent(serial: (events?.played?.serial ?? 0) + 1, event: event)
        }
        scene.onNote = { [weak events] note in
            guard let events else { return }
            events.note = MoveNoteShown(note: note, serial: (events.note?.serial ?? 0) + 1)
        }
        scene.onUndo = { [weak events] offer in events?.undo = offer }
        scene.onAsk = { [weak events] ask in events?.ask = ask }
        scene.onCoach = { [weak events] coach in
            if events?.coach != coach { events?.coach = coach }
        }
        scene.onTurnCue = { [weak events] cue in events?.turnCue = cue }
        scene.onController = { [weak events] offer in events?.controller = offer }
        scene.tv = tvFrame
        self.scene = scene
        events.shown = scene.shownRevealed
        sync(scene)
        #if DEBUG
        // `-show-look` (screenshots): the table menu open on its look tray; `-show-menu`: open.
        if CommandLine.arguments.contains("-show-look") || CommandLine.arguments.contains("-show-menu") {
            Task {
                try? await Task.sleep(for: .milliseconds(900))
                events.menuOpen = true
            }
        }
        // `-demo pending`: a card goes to the discard by itself, and the demo server never answers.
        if DemoMode.from() == .pending {
            Task { [weak scene, session] in
                try? await Task.sleep(for: .milliseconds(1500))
                guard let scene, let card = session.store.room?.game?.hands[0]?.first(where: { Card(id: $0) != .cucumber })
                else { return }
                scene.tryDiscard(card, target: nil)
            }
        }
        // `-show-hits` (screenshots, Cards): the hand card that can hit the most groups is picked, so the
        // hit list shows (or, with none, a Cucumber, so the skip list does); `-show-hit-picked`: and
        // its first group too (`-show-hit-picked-last`: its last).
        if CommandLine.arguments.contains("-show-hits") {
            Task { [weak scene] in
                try? await Task.sleep(for: .milliseconds(1200))
                guard let scene, let model = scene.model, let seat = scene.actingSeat else { return }
                let cards = scene.hand.cards.compactMap(\.card)
                let best = cards.max(by: { model.hitTargets(card: $0, seat: seat).count < model.hitTargets(card: $1, seat: seat).count })
                    .flatMap { model.hitTargets(card: $0, seat: seat).isEmpty ? nil : $0 }
                guard let card = best ?? cards.first(where: { Card(id: $0) == .cucumber }) else { return }
                scene.liftedCard = card
                guard CommandLine.arguments.contains("-show-hit-picked") else { return }
                try? await Task.sleep(for: .milliseconds(300))
                // `-show-hit-picked-last`: the list's last group (another seat's, a long name).
                let choices = events.controller.hit?.choices ?? []
                let last = CommandLine.arguments.contains("-show-hit-picked-last")
                if let choice = last ? choices.last : choices.first { pickTarget(choice.target) }
            }
        }
        // `-show-scoreboard` (screenshots): the scoreboard over the table as it opens.
        if CommandLine.arguments.contains("-show-scoreboard"), let room = session.store.room {
            events.scoreboard = TableModel(room: room)
        }
        // `-show-player <seat>` (screenshots): that seat's player card over the table.
        let args = CommandLine.arguments
        if let i = args.firstIndex(of: "-show-player"), let seat = args[safe: i + 1].flatMap(Int.init),
           let room = session.store.room {
            events.player = PlayerTap(model: TableModel(room: room), seat: seat)
        }
        #endif
        // Synchronous: buffered intents are queued ahead of live ones.
        session.attachTable { [weak scene] intent in
            scene?.enqueue(intent)
        }
    }

    /// Tells the coach what the table shows now and saves what that person has now seen.
    private func feedCoach(allowNew: Bool) {
        let shown = coachView
        let person = shown?.person.id
        var seen = person.flatMap { model.tipsSeen[$0] } ?? []
        #if DEBUG
        // `-tips-played` (screenshots): as if the how-to-play tips were seen, so the gesture
        // tips (tap a cat, swipe home) come up.
        if CommandLine.arguments.contains("-tips-played") {
            seen.formUnion(Set(CoachTip.allCases).subtracting([.scores, .cats, .swipeHome]))
        }
        #endif
        let marked = coach.update(shown?.context, seen: seen, allowNew: allowNew && !(shown?.busy ?? true))
        if let person, !marked.isEmpty { model.markTipsSeen(marked, person: person) }
    }

    /// The first time this phone plays with a human on another phone, offer push — unless the
    /// system already has an answer (then there's nothing to prime).
    private func checkPriming() {
        guard !primingChecked, let table, PushPolicy.shouldPrime(model: table, primed: settings.pushPrimed),
              let push = model.push else { return }
        primingChecked = true
        Task {
            if await push.authorizationStatus() == .notDetermined {
                priming = true
            } else {
                settings.pushPrimed = true
            }
        }
    }

    /// A move note's words, naming whoever has the move when it isn't this phone's.
    private func noteText(_ note: MoveNote) -> String {
        let turn = table.flatMap { table in
            table.isMyTurn && !table.isMultiSeat ? nil : table.currentSeat.map { SeatInfo.name(table.room, $0) }
        }
        return MoveNoteCopy.text(note, turnName: turn)
    }

    // MARK: player cards and looks

    /// Every pair of this phone's seated people, the owner's first, for the player card; nil
    /// while streaks are off or not answered yet.
    private var streakCandidates: [(person: String, view: StreakView)]? {
        guard model.streaks.enabled == true, let table else { return nil }
        let mine = table.mySeats.compactMap { table.room.seats[safe: $0]?.person }
        let owner = model.people.owner?.id
        let ordered = mine.filter { $0.id == owner } + mine.filter { $0.id != owner }
        return ordered.flatMap { person in model.streaks.views(for: person.id).map { (person: person.id, view: $0) } }
    }

    private func lookIsBack(_ change: RoomStore.LookChange) -> Bool {
        lastLook.map { $0.rug == change.look.rug } ?? false
    }

    private func lookArt(_ change: RoomStore.LookChange) -> String {
        lookIsBack(change) ? ArtName.Habit.back(change.look.back) : ArtName.Habit.rug(change.look.rug)
    }

    /// The look before the last change (for the pill: what changed).
    @State private var lastLook: Look?

    #if DEBUG
    private var streakProbe: String {
        guard let candidates = streakCandidates, let table else { return "-" }
        let others = table.room.seats.indices.filter { !table.mySeats.contains($0) }.compactMap { table.room.seats[$0].person }
        guard let pick = TableStreak.pick(code: session.code, candidates: candidates, reported: session.streakPairs, others: others)
        else { return "-" }
        let view = pick.view
        let serial = session.stamps.latest(pair: view.pair, person: pick.person)?.serial ?? 0
        return "\(view.count)|\(view.me ? 1 : 0)|\(view.them ? 1 : 0)|\(view.kept ? 1 : 0)|\(serial)"
    }
    #endif

    /// Hidden values for the UI tests: the table's look and code.
    private var probes: some View {
        let look = table?.room.look ?? .standard
        return ZStack {
            Color.clear.frame(width: 1, height: 1)
                .accessibilityElement()
                .accessibilityIdentifier("table.look")
                .accessibilityValue("\(look.rug)|\(look.back)")
            Color.clear.frame(width: 1, height: 1)
                .accessibilityElement()
                .accessibilityIdentifier("table.code")
                .accessibilityValue(session.code)
            #if DEBUG
            // The top pair seated here as the table hears it: `count|me|them|kept|stamp serial`.
            // The table draws no badge (the streak is on the player's card); UI tests read this.
            Color.clear.frame(width: 1, height: 1)
                .accessibilityElement()
                .accessibilityIdentifier("table.streak.debug")
                .accessibilityValue(streakProbe)
            #endif
        }
        .allowsHitTesting(false)
        .onChange(of: look, initial: true) { old, _ in lastLook = old }
    }

    private var againState: GameOverView.Again? {
        _ = againTick
        guard PlayAgain.available(session.store.room) else { return nil }
        if session.store.rematch != nil { return .go }
        return playAgain.isWaiting() ? .waiting : .ask
    }

    private func tapPlayAgain() {
        switch playAgain.tap(room: session.store.room, rematch: session.store.rematch) {
        case .send:
            session.send(.rematch)
            // No answer by then (the send never left, or the deal failed): the pill wakes up again.
            Task {
                try? await Task.sleep(for: .seconds(PlayAgain.wait + 0.2))
                againTick += 1
            }
        case .jump(let code): model.openRematch(code: code, from: session.code)
        case .none: break
        }
    }

    /// The mock banner's player: this phone's first seat, else the owner.
    private var primingPerson: Person {
        if let seat = table?.mySeats.first { return person(seat) }
        return model.people.owner ?? Person(id: "", name: "", cat: 0)
    }

    /// The person at a seat of this phone (a placeholder if the snapshot lacks one).
    private func person(_ seat: Seat) -> Person {
        session.store.room?.seats[safe: seat]?.person ?? Person(id: "", name: "", cat: 0)
    }

    /// The winners' people; a House Cat bot as `GameOverView.botWinner`.
    private func people(_ seats: [Seat]) -> [Person] {
        guard let room = session.store.room else { return [] }
        return seats.map { seat in
            room.seats[safe: seat]?.person ?? GameOverView.botWinner(name: SeatInfo.name(room, seat))
        }
    }

    /// Reconciles the scene with the store's room and pass-and-play reveal.
    private func sync(_ target: TableScene? = nil) {
        guard let room = session.store.room, let scene = target ?? scene else { return }
        let table = TableModel(room: room)
        #if DEBUG
        // `-demo handoff`: skip the hold so a hand is shown to hide later.
        if DemoMode.from() == .handoff, case .curtain = pass.state { session.store.completeHold() }
        #endif
        scene.setLook(room.look ?? .standard)
        // The scene hides at once when `revealed` goes away; a new reveal lands on its timeline.
        scene.reconcile(table, revealed: pass.revealed, epoch: pass.epoch)
        #if DEBUG
        scene.stageProbe = StageProbe(seq: session.store.lastSeq, pass: pass.state)
        scene.timelineLog("stage seq \(session.store.lastSeq) turn \(table.game?.turn ?? -1) \(table.game?.step.rawValue ?? "-") pass \(pass.state) shown \(String(describing: events.shown)) scene \(String(describing: scene.shownRevealed))")
        #endif
    }
}

/// A game event the scene just played, numbered so the same event twice still counts.
struct PlayedEvent: Equatable {
    let serial: Int
    let event: GameEvent
}

/// A cat tapped in the top bar: its seat on the table as the scene drew it.
private struct PlayerTap: Equatable {
    let model: TableModel
    let seat: Seat
}

/// What `TableStage` reacts to: the store's room and its pass-and-play decision.
private struct StageInput: Equatable {
    let room: RoomView?
    let pass: PassAndPlay
}

/// What the coach's settle timer restarts on.
private struct CoachWait: Equatable {
    let table: TableCoach?
    let tip: CoachTip?
}

/// What the table scene's callbacks set, kept apart from `TableStage` so the scene's closures
/// can hold it weakly (see `TableStage.attach`).
@MainActor @Observable
private final class StageEvents {
    var menuOpen = false
    /// The scoreboard is up, showing this table (as the scene drew it).
    var scoreboard: TableModel?
    /// A player's card is up (a cat in the top bar was tapped).
    var player: PlayerTap?
    /// Set by the scene when the game-over celebration is done.
    var winners: [Seat]?
    /// The game ended while this phone was at the table: its celebration played here.
    var sawGameEnd = false
    /// The seat whose hand the scene shows face up right now (its `shownRevealed`).
    var shown: Seat?
    /// Bumped by a tap on the table itself while this phone can't act.
    var tableTaps = 0
    /// The last game event the scene played live (set by `TableScene.onEvent`, bumped per event).
    var played: PlayedEvent?
    /// The scene's view of the face-up hand for the first-game coach.
    var coach: TableCoach?
    /// Whose turn the scene says to show.
    var turnCue: TurnCue?
    /// The scene's latest "that move didn't go" reason.
    var note: MoveNoteShown?
    /// A discard waiting on the pile with its Undo.
    var undo: UndoOffer?
    /// "Lay down first?" is up for this discard (`TableScene.onAsk`).
    var ask: DiscardAsk?
    /// What the action row offers on Cards.
    var controller = ControllerOffer()
}

/// The small cats of this phone's seats along the bottom, while another seat plays: tap one
/// to put the curtain up for that person and hold to peek at their hand.
private struct LocalCatsRow: View {
    let cats: [(seat: Seat, person: Person)]
    /// The table's frame at a TV, and on Cards the scene's trays (they sit elsewhere there).
    let tv: TVFrame?
    let trays: CGRect?
    let onTap: (Seat) -> Void

    private static let side: CGFloat = 60

    var body: some View {
        GeometryReader { geo in
            let insets = geo.safeAreaInsets
            let full = CGSize(
                width: geo.size.width + insets.leading + insets.trailing,
                height: geo.size.height + insets.top + insets.bottom)
            // The trays' strip, empty while no hand is face up (scene space: y up from the bottom).
            let trays = self.trays ?? TableLayout(full: full, insets: insets, tv: tv).traysFrame
            HStack(spacing: 18) {
                ForEach(cats, id: \.seat) { cat in
                    LocalCat(seat: cat.seat, person: cat.person, side: Self.side) { onTap(cat.seat) }
                }
            }
            .position(x: geo.size.width / 2, y: full.height - trays.midY - insets.top)
        }
    }
}

private struct LocalCat: View {
    let seat: Seat
    let person: Person
    let side: CGFloat
    let action: () -> Void

    var body: some View {
        Button {
            Haptics.shared.tick()
            Sound.shared.play(ArtName.Sound.sfxPop)
            action()
        } label: {
            ZStack {
                Circle()
                    .fill(Palette.night.opacity(0.85))
                    .overlay(Circle().strokeBorder(SeatInfo.ringColor(seat), lineWidth: 5))
                    .overlay(Circle().strokeBorder(Palette.ink, lineWidth: 2).padding(-1))
                Image(ArtName.cat(person.cat, .idle))
                    .resizable()
                    .scaledToFit()
                    .padding(4)
                Image(ArtName.badgePhone)
                    .resizable()
                    .scaledToFit()
                    .frame(width: side * 0.36, height: side * 0.36)
                    .offset(x: side * 0.36, y: side * 0.34)
            }
            .frame(width: side, height: side)
            .shadow(color: Palette.ink.opacity(0.5), radius: 0, x: 0, y: 4)
            .overlay(alignment: .bottom) {
                NameTag(person.name, maxWidth: 96)
                    .offset(y: 14)
            }
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(
            "Peek at \(person.name)'s cards",
            comment: "VoiceOver: one of this phone's players in the row at the bottom; opens the curtain for them"))
        .accessibilityIdentifier("table.local.\(seat)")
    }
}

/// Cat Tower's chrome while a TV shows the table: the Cards/Table switch in its band at the top
/// (in the same place on both, the paw at its right end on Cards), and on Cards the status line
/// and the action row in the bands the controller layout leaves for them. It measures its pieces
/// at the person's text size and tells the stage how the scene should draw (`TVFrame`): the
/// cards shrink to make room, and when even that can't, the status line gives up height.
private struct CardsChrome: View {
    let shown: TableShown
    let status: (text: String, mine: Bool)?
    let offer: ControllerOffer
    let picked: HitTarget?
    let onSwitch: (TablePick) -> Void
    let onPick: (HitTarget) -> Void
    let onHit: () -> Void
    let onCancel: () -> Void
    let onSkip: (Seat) -> Void
    let onLayDown: () -> Void
    let onFrame: (TVFrame) -> Void

    /// The pieces' heights at this text size (`templates`).
    @State private var measured = Measured()

    private struct Measured: Equatable {
        var band: CGFloat = 38
        var status: CGFloat = 30
        var pill: CGFloat = 44
        /// What the action row holds now, wrapped to its width (0: nothing).
        var actions: CGFloat = 0
    }

    var body: some View {
        GeometryReader { geo in
            let insets = geo.safeAreaInsets
            let full = CGSize(
                width: geo.size.width + insets.leading + insets.trailing,
                height: geo.size.height + insets.top + insets.bottom)
            let (frame, layout) = Self.frame(full: full, insets: insets, measured: measured, shown: shown)
            // The scene's own action row once it has drawn (it moves with the hand's size).
            let actionRow = offer.frames?.actionRow ?? layout.actionRow
            // Scene space (y up from the bottom of the screen) to this view's.
            let local: (CGRect) -> CGRect = { r in
                CGRect(x: r.minX - insets.leading, y: full.height - r.maxY - insets.top, width: r.width, height: r.height)
            }
            let band = local(layout.switchBand)
            ZStack(alignment: .topLeading) {
                ViewSwitch(shown: shown, onPick: onSwitch)
                    // Clear of the paw at the band's right end, and centred.
                    .frame(maxWidth: max(band.width - 2 * (TableLayout.buttonHit + 8), 160))
                    .position(x: band.midX, y: band.midY)
                if shown == .cards {
                    let line = local(layout.statusLine)
                    if let status, line.height > 4 {
                        StatusLine(text: status.text, mine: status.mine)
                            .frame(width: line.width, height: line.height)
                            .position(x: line.midX, y: line.midY)
                            // A new line for new words, so a change under an animation fades two
                            // drawn layers and animates no text (`TilesChrome` has why).
                            .id(status.text)
                            .transition(.opacity)
                    }
                    let row = local(actionRow)
                    ControllerActions(
                        offer: offer, picked: picked, onPick: onPick, onHit: onHit, onCancel: onCancel, onSkip: onSkip,
                        onLayDown: onLayDown)
                        .frame(width: row.width, height: row.height)
                        .position(x: row.midX, y: row.midY)
                        .transition(.opacity)
                }
            }
            .onChange(of: frame, initial: true) { _, frame in onFrame(frame) }
            .background { templates(width: layout.actionRow.width) }
            .environment(\.chromeRoom, ChromeType.room(full))
        }
        .animation(.spring(duration: 0.25, bounce: 0.2).paced, value: offer)
        .animation(.spring(duration: 0.25, bounce: 0.2).paced, value: picked)
    }

    /// The scene's frame for `shown`, and the controller layout the chrome sits in (the switch's
    /// band is in the same place on Table). Short of room even with the smallest cards, the status
    /// line gives up what is missing (`TableLayout.chromeOverflow`).
    private static func frame(full: CGSize, insets: EdgeInsets, measured: Measured, shown: TableShown) -> (TVFrame, TableLayout) {
        // One line of pills at least; more when the chips wrap, up to three (then it scrolls); four
        // beside the piles on a landscape iPad, where the row is half as wide.
        let sideBySide = TableLayout.arrangement(for: full) == .wide
        let most = sideBySide ? 4 * measured.pill + 18 : 3 * measured.pill + 12
        let lines = min(max(measured.actions, measured.pill), most)
        var chrome = ControllerChrome(switchBand: measured.band + 6, status: measured.status + 2, actions: lines + 6)
        var layout = TableLayout(full: full, insets: insets, tv: .cards(chrome))
        if !layout.fits {
            chrome.status = max(chrome.status - layout.chromeOverflow.rounded(.up), 0)
            layout = TableLayout(full: full, insets: insets, tv: .cards(chrome))
        }
        return (shown == .cards ? .cards(chrome) : .table(switchBand: layout.switchBand.height), layout)
    }

    /// Unseen copies of the pieces, for their heights at this text size, and of the action row's
    /// pills wrapped to its `width`.
    private func templates(width: CGFloat) -> some View {
        VStack {
            ControllerActions(
                offer: offer, picked: picked, onPick: { _ in }, onHit: {}, onCancel: {}, onSkip: { _ in }, onLayDown: {})
                .content
                .frame(width: max(width, 1))
                .fixedSize(horizontal: false, vertical: true)
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { measured.actions = $0 }
            ViewSwitch(shown: .table) { _ in }
                .fixedSize()
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { measured.band = $0 }
            StatusLine(text: "Your turn", mine: true)
                .fixedSize()
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { measured.status = $0 }
            ActionPill(title: "Hit", style: .go) {}
                .fixedSize()
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { measured.pill = $0 }
        }
        .hidden()
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}
