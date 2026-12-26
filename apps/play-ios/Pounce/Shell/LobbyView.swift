import PounceKit
import SwiftUI

/// The lobby, one screen for host and guests (spec §5.5, first-run funnel part 1): the table's
/// name up top (the host or anyone seated taps it to rename the table) with the room code beside
/// it, the rug and its cushions (the server's seats) as the hero, then the ways a family plays
/// together for the next free seat, and the big orange start pill for every seated phone.
///
/// The host's tray under the rug fills the next free seat four ways: people in the same room on
/// their own phones (the QR code and the room code, over the rug), family far away (the share
/// sheet, Messages first), someone on this phone (pass and play) and a House Cat. A host's first
/// table opens with a House Cat already seated, so Start is lit; a person who joins takes the
/// House Cat's seat. A guest's lobby keeps the rug and its people up front, with one small
/// "Add a player" pill. Tapping a cushion opens the seat menu for everything else.
struct LobbyView: View {
    @Environment(AppModel.self) private var model
    let session: RoomSession
    /// False while the socket is reconnecting: the seats and buttons don't take taps.
    let interactive: Bool

    private typealias Control = LobbyWiggle

    /// Who the person picker seats, and how.
    private enum PickerTarget: Identifiable {
        case claim(Int)
        case swap(Int)

        var id: String {
            switch self {
            case .claim(let s): "claim-\(s)"
            case .swap(let s): "swap-\(s)"
            }
        }

        var seat: Int {
            switch self {
            case .claim(let s), .swap(let s): s
            }
        }
    }

    @State private var menuSeat: Int?
    @State private var picker: PickerTarget?
    @State private var sharing = false
    @State private var showQR = false
    @State private var renaming = false
    /// "Start with 3 players?": Start was tapped with seats still open (it closes them).
    @State private var confirmingStart = false
    @State private var wiggles: [Control: Int] = [:]
    @State private var lastTapped: Control?
    @State private var rugFrame: CGRect = .zero
    /// The landscape iPad lobby shows the QR code in its side panel, not over the rug.
    @State private var qrInPanel = false
    /// The seat the host picked "Swap seats" on; the next seat tapped trades places.
    @State private var swapFrom: Int?
    /// The seat the host is dragging to another cushion, how far, and the cushion it would swap with.
    @State private var dragging: Int?
    @State private var dragOffset: CGSize = .zero
    @State private var dropOn: Int?
    /// Birdwatch: the rule set as the pills show it (the room's, or the host's tap on its way).
    @State private var rules: BirdRules = .official

    private var isBird: Bool { room?.isBirdwatch == true }
    private var isTumble: Bool { room?.isTumble == true }
    @State private var cats: TumbleCats = .easy
    /// Cat Tower's length as shown (3 or 10), ahead of the server's answer.
    @State private var levels = Rules.phases.count

    private var room: RoomView? { session.store.room }
    private var table: TableModel? { session.model }
    private var seated: Bool { !(table?.mySeats.isEmpty ?? true) }
    private var shareURL: URL { DeepLink.shareURL(code: session.code) }
    /// The first open seat (where the seat tip points), if this phone is seated.
    private var firstOpenSeat: Int? { seated ? room?.seats.firstIndex { $0.kind == .open } : nil }
    private var tableName: String { room?.title ?? TableName.fallback(code: session.code) }
    /// The server takes a rename from the host or any seated phone, never from a kitten's (a
    /// kitten types no names, spec §14.1).
    private var canRename: Bool { (seated || room?.youAreHost == true) && model.ageBand != .kitten }

    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        ZStack {
            RoomBackground()
            if sizeClass == .regular {
                roomy
            } else {
                VStack(spacing: 6) {
                    topBar
                    if isBird { rulePills.padding(.horizontal, 14) }
                    if isTumble { catsPills.padding(.horizontal, 14) }
                    rug
                        .allowsHitTesting(interactive)
                    startRow
                        .allowsHitTesting(interactive)
                }
                .padding(.bottom, 10)
            }
            if let menuSeat, let room, room.seats.indices.contains(menuSeat) {
                SeatMenu(
                    title: seatTitle(menuSeat, room.seats[menuSeat]), center: cushionCenter(menuSeat), toward: rugCenter,
                    items: menuItems(menuSeat, room.seats[menuSeat])
                ) {
                    self.menuSeat = nil
                }
                .transition(.opacity)
            }
            if confirmingStart, let table, let messages = table.startClosingOpenSeats {
                StartConfirm(players: table.playerCount, open: table.blockingSeats.count) {
                    confirmingStart = false
                    // The QR code goes, or it would open a seat again as the others close.
                    showQR = false
                    for message in messages { session.send(message) }
                } onWait: {
                    confirmingStart = false
                }
                .transition(.opacity)
            }
        }
        .overlay(alignment: .top) {
            if let swapFrom, let room {
                HStack(spacing: 10) {
                    OutlinedText(String(localized: "Swap \(SeatInfo.name(room, swapFrom).isEmpty ? String(localized: "this seat", comment: "Lobby: an empty seat being swapped") : SeatInfo.name(room, swapFrom)) with…", comment: "Lobby: the host picked Swap seats; tap the other seat"),
                                 size: 18, width: 3, lines: 2)
                    PillButton(icon: nil, color: Palette.violet, size: .small, width: 96,
                               title: String(localized: "Cancel", comment: "Lobby: stop swapping seats"), accessibilityLabel: "Cancel") {
                        self.swapFrom = nil
                    }
                    .accessibilityIdentifier("lobby.swap.cancel")
                }
                .padding(.horizontal, 14).padding(.vertical, 8)
                .background(Capsule().fill(Palette.ink.opacity(0.85)))
                .padding(.top, 60)
                .transition(.move(edge: .top).combined(with: .opacity))
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("lobby.swap")
            }
        }
        .animation(.easeOut(duration: 0.15).paced, value: swapFrom)
        .onChange(of: room?.options?.rules, initial: true) { _, next in if let next, next != rules { rules = next } }
        .onChange(of: room?.options?.cats, initial: true) { _, next in if let next, next != cats { cats = next } }
        .onChange(of: room?.towerLevels, initial: true) { _, next in if let next, next != levels { levels = next } }
        .coordinateSpace(.named("lobby"))
        // Tips wait while a seat menu, a sheet or the start question is up.
        .tipHost(.lobby, paused: menuSeat != nil || picker != nil || sharing || renaming || confirmingStart || !interactive)
        .animation(.easeOut(duration: 0.15).paced, value: menuSeat)
        .animation(.easeOut(duration: 0.15).paced, value: confirmingStart)
        // Someone took the last open seat, or the game began: nothing left to confirm.
        .onChange(of: table?.startClosingOpenSeats == nil) { _, gone in
            if gone { confirmingStart = false }
        }
        .background(ShareRoom(
            isPresented: $sharing, url: shareURL, tableName: tableName, inviteCode: session.code,
            catArt: ArtName.cat(hostCat, .idle),
            onSent: { model.noteInvited(code: session.code) }))
        // A QR code on screen is an invite too: someone can scan it. While it shows, a seat stays
        // open for the next phone in the room (one after another, they all sit down).
        .onChange(of: showQR) { _, shown in
            if shown {
                model.noteInvited(code: session.code)
                openASeat()
            }
        }
        .onChange(of: table?.firstOpenSeat == nil) { _, none in
            if none && showQR { openASeat() }
        }
        .sheet(isPresented: $renaming) {
            RenameTableView(current: tableName, onCancel: { renaming = false }) { name in
                renaming = false
                session.send(.rename(name: name))
            }
            .presentationDetents([.medium])
            .presentationDragIndicator(.visible)
            .presentationBackground(Palette.night)
        }
        .sheet(item: $picker) { target in
            personPicker(target)
                .presentationDetents([.large])
                .presentationDragIndicator(.hidden)
                .presentationBackground(Palette.night)
        }
        .onChange(of: session.lobbyNope) { nope() }
        .onChange(of: interactive) { _, on in
            if !on {
                menuSeat = nil
                renaming = false
                confirmingStart = false
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("screen-lobby")
    }

    // MARK: roomy (iPad)

    /// A regular-width window. Wide: a panel on the left with the table's name, the room code,
    /// invite and QR (the code shows right there in the panel) and the start pill; the rug and
    /// its cushions fill the right. Tall: the phone's column with a bigger code and the rug
    /// capped to a comfortable size, so the cushions don't balloon.
    private var roomy: some View {
        GeometryReader { geo in
            let side = Roomy.sideBySide(geo.size)
            Group {
                if side {
                    HStack(spacing: 24) {
                        infoPanel(height: geo.size.height)
                            // Wide enough for the host's tray with all its ways, so it never runs off the edge.
                            .frame(width: min(geo.size.width * 0.4, 470))
                        rug
                            .frame(maxWidth: min(geo.size.height * 1.15, 900))
                            .allowsHitTesting(interactive)
                    }
                    .padding(.horizontal, 28)
                    .padding(.vertical, 20)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .overlay(alignment: .topLeading) {
                        CornerHomeButton { model.goHome() }
                            .accessibilityIdentifier("lobby.home")
                            .padding(.leading, 16)
                            .padding(.top, 2)
                    }
                } else {
                    VStack(spacing: 14) {
                        topBar
                            .padding(.horizontal, 12)
                            .padding(.vertical, 6)
                        if isBird { rulePills.frame(maxWidth: 560) }
                        if isTumble { catsPills.frame(maxWidth: 420) }
                        rug
                            .frame(maxWidth: 820)
                            .allowsHitTesting(interactive)
                        startRow
                            .frame(maxWidth: 560)
                            .allowsHitTesting(interactive)
                    }
                    .padding(.bottom, 24)
                }
            }
            .onChange(of: side, initial: true) { _, wide in qrInPanel = wide }
        }
    }

    /// The landscape lobby's left panel: name and code, the QR code when it's up, the ways to
    /// add a player, start.
    private func infoPanel(height: CGFloat) -> some View {
        RoomyPanel {
            VStack(spacing: 22) {
                TableNameTitle(name: tableName, editable: canRename && interactive) {
                    renaming = true
                }
                .accessibilityIdentifier("lobby.name")
                .padding(.top, 8)
                codeChip(size: 30)
                    .allowsHitTesting(interactive)
                if isBird { rulePills }
                if isTumble { catsPills }
                if showQR {
                    QRTile(text: shareURL.absoluteString, side: min(220, height * 0.3))
                        .onTapGesture { withAnimation(.spring(duration: 0.3).paced) { showQR = false } }
                        .transition(.scale(scale: 0.3).combined(with: .opacity))
                        .accessibilityLabel("QR code for this table")
                        .accessibilityAddTraits(.isImage)
                        .accessibilityIdentifier("lobby.qrcode")
                }
                startRow
                    .allowsHitTesting(interactive)
                    .padding(.top, 6)
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 34)
            .frame(maxWidth: .infinity)
        }
        .padding(.top, 56)
    }

    // MARK: header

    /// Home, the table's name, and the room code: small, readable across a room, and a tap
    /// shows the QR code for phones in the room.
    private var topBar: some View {
        HStack(spacing: 8) {
            CornerHomeButton { model.goHome() }
                .accessibilityIdentifier("lobby.home")
            TableNameTitle(name: tableName, size: sizeClass == .regular ? 26 : 20, editable: canRename && interactive) {
                renaming = true
            }
            .accessibilityIdentifier("lobby.name")
            .frame(maxWidth: .infinity)
            codeChip(size: sizeClass == .regular ? 28 : 20)
                .allowsHitTesting(interactive)
        }
        .padding(.horizontal, 12)
        .frame(height: 56)
    }

    /// The room code on a violet capsule. Seated, a tap shows (or hides) the QR code.
    private func codeChip(size: CGFloat) -> some View {
        Button {
            guard seated else { return }
            toggleQR()
        } label: {
            OutlinedText(session.code, size: size, fill: .white, width: size * 0.09)
                .fixedSize()
                .padding(.horizontal, size * 0.55)
                .padding(.vertical, size * 0.22)
                .background(
                    Capsule()
                        .fill(LinearGradient(
                            colors: [Palette.violet.mix(with: .white, by: 0.25), Palette.violet,
                                     Palette.violet.mix(with: Palette.ink, by: 0.35)],
                            startPoint: .top, endPoint: .bottom))
                        .overlay(Capsule().strokeBorder(Palette.ink, lineWidth: max(3, size * 0.14)))
                        .shadow(color: Palette.ink.opacity(0.5), radius: 0, x: 0, y: 4))
                .frame(minHeight: 44)
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
        .accessibilityElement()
        .accessibilityLabel(Text("Room code \(spelled(session.code))"))
        .accessibilityHint(seated ? Text(showQR ? "Hide QR code" : "Show QR code") : Text(""))
        .accessibilityAddTraits(seated ? .isButton : .isStaticText)
        .accessibilityIdentifier("lobby.code")
    }

    private func toggleQR() {
        lastTapped = .scan
        Haptics.shared.tick()
        withAnimation(.spring(duration: 0.4, bounce: 0.4).paced) { showQR.toggle() }
    }

    /// Someone is coming: a seat for them, unless one is open already (`inviteMessages`).
    private func openASeat() {
        for message in table?.inviteMessages ?? [] { session.send(message) }
    }

    // MARK: rug and cushions

    private var rug: some View {
        GeometryReader { geo in
            let side = min(geo.size.width, geo.size.height / 0.86)
            let cushion = Self.cushionWidth(side: side, height: geo.size.height, seats: room.map { TableRing.lobby($0.seats).ring.count } ?? 0)
            ZStack {
                Image(ArtName.rug)
                    .resizable()
                    .frame(width: side * 0.96, height: side * 0.8)
                    .shadow(color: Palette.ink.opacity(0.4), radius: 0, x: 0, y: 8)
                    .position(x: geo.size.width / 2, y: geo.size.height / 2)
                    .accessibilityHidden(true)
                if let room {
                    let places = Self.places(room, in: geo.size, side: side)
                    ForEach(Self.spots(room), id: \.self) { spot in
                        let i = spot.seat
                        cushionButton(i, room.seats[i], width: room.seats[i].kind == .closed ? cushion * 0.8 : cushion)
                            .highPriorityGesture(arrange(i, places: places, reach: cushion * 0.7), including: canArrange(i) ? .all : .subviews)
                            .scaleEffect(dragging == i ? 1.12 : 1)
                            .offset(dragging == i ? dragOffset : .zero)
                            .zIndex(dragging == i ? 1 : 0)
                            .position(places[i] ?? CGPoint(x: geo.size.width / 2, y: geo.size.height / 2))
                    }
                }
                if showQR && !qrInPanel {
                    QRTile(text: shareURL.absoluteString, side: min(side * 0.5, 240))
                        .overlay(alignment: .bottom) {
                            // The code too, for a phone that types it into Join.
                            OutlinedText(session.code, size: 26, fill: .white, width: 3)
                                .fixedSize()
                                .padding(.horizontal, 14)
                                .padding(.vertical, 3)
                                .background(Capsule().fill(Palette.violet).overlay(Capsule().strokeBorder(Palette.ink, lineWidth: 4)))
                                .offset(y: 22)
                                .accessibilityHidden(true)
                        }
                        .onTapGesture { withAnimation(.spring(duration: 0.3).paced) { showQR = false } }
                        .position(x: geo.size.width / 2, y: geo.size.height / 2 - 10)
                        .transition(.scale(scale: 0.3).combined(with: .opacity))
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel("QR code for this table")
                        .accessibilityAddTraits(.isImage)
                        .accessibilityIdentifier("lobby.qrcode")
                }
            }
        }
        // Cats glide to their new cushions when seats swap, or when one joins and the ring re-spaces.
        .animation(.spring(response: 0.45, dampingFraction: 0.78).paced, value: room.map(Self.spots))
        .onGeometryChange(for: CGRect.self) { $0.frame(in: .named("lobby")) } action: { rugFrame = $0 }
        .frame(maxHeight: .infinity)
    }

    /// One cushion on the rug, keyed by who sits there, so a swapped cat glides to its new place.
    private struct Spot: Hashable {
        let seat: Int
        let who: String
    }

    /// The cushions the rug shows: the seats in play (`TableRing`), and the first closed seat as
    /// the spot to add the next player.
    private static func spots(_ room: RoomView) -> [Spot] {
        let (ring, add) = TableRing.lobby(room.seats)
        return (ring + (add.map { [$0] } ?? [])).map { i in
            let seat = room.seats[i]
            let who = switch seat.kind {
            case .human: "p:\(seat.person?.id ?? "")"
            case .bot: "b:\(i)"
            case .open: "o:\(i)"
            case .closed: "c:\(i)"
            }
            return Spot(seat: i, who: who)
        }
    }

    /// The rug is the table the game deals: the seats in play around it in play order, clockwise,
    /// this phone's seat at the bottom with the next player on its left (as every table draws
    /// it), and the spot to add someone just inside the ring between the last seat and the first.
    private static func places(_ room: RoomView, in size: CGSize, side: CGFloat) -> [Int: CGPoint] {
        let (ring, add) = TableRing.lobby(room.seats)
        let bottom = TableRing.bottom(of: ring, in: room.seats)
        // A little above the middle: each cat stands up from its cushion and its name hangs below,
        // so the bottom seat needs more room under it than the top one over it.
        let center = CGPoint(x: size.width / 2, y: size.height * 0.47)
        let rx = side * 0.33
        let ry = Self.ringHeight(side: side, height: size.height)
        var out: [Int: CGPoint] = [:]
        for (k, i) in ring.enumerated() {
            out[i] = TableRing.point(TableRing.angle(k, of: ring.count, bottom: bottom), center: center, rx: rx, ry: ry)
        }
        if let add {
            out[add] = TableRing.point(TableRing.addAngle(of: ring.count, bottom: bottom), center: center, rx: rx * 0.6, ry: ry * 0.6)
        }
        return out
    }

    /// The ring's radius up and down the rug.
    private static func ringHeight(side: CGFloat, height: CGFloat) -> CGFloat { min(side * 0.3, height * 0.28) }

    /// A quarter of the rug. With six seats two sit one above the other, a ring's radius apart,
    /// and the lower cat's ears stay clear of the name (`nameRoom`) over them: a name doesn't
    /// shrink with the rug, so on a small phone the cats do.
    private static func cushionWidth(side: CGFloat, height: CGFloat, seats: Int) -> CGFloat {
        let nameRoom: CGFloat = 22
        let full = side * 0.25
        return seats < 6 ? full : min(full, ringHeight(side: side, height: height) - nameRoom)
    }

    private var rugCenter: CGPoint { CGPoint(x: rugFrame.midX, y: rugFrame.midY) }

    private func cushionCenter(_ i: Int) -> CGPoint {
        guard let room else { return .zero }
        let side = min(rugFrame.width, rugFrame.height / 0.86)
        let p = Self.places(room, in: rugFrame.size, side: side)[i] ?? CGPoint(x: rugFrame.width / 2, y: rugFrame.height / 2)
        return CGPoint(x: rugFrame.minX + p.x, y: rugFrame.minY + p.y)
    }

    // MARK: arranging the table

    /// The host arranges the table: any seat in play can trade places with another, so the rug
    /// (and the game, and Birdwatch's teams) match the real table.
    private var canArrangeAny: Bool {
        guard let room, room.youAreHost, seated else { return false }
        return TableRing.lobby(room.seats).ring.count >= 2
    }

    private func canArrange(_ i: Int) -> Bool {
        guard canArrangeAny, let room, room.seats.indices.contains(i) else { return false }
        return room.seats[i].kind != .closed
    }

    /// Drag a cushion onto another to swap them: it lifts and follows the finger, the cushion
    /// under it lights, and letting go anywhere else puts it back.
    private func arrange(_ i: Int, places: [Int: CGPoint], reach: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 12, coordinateSpace: .global)
            .onChanged { drag in
                if dragging != i {
                    dragging = i
                    menuSeat = nil
                    swapFrom = nil
                    Haptics.shared.tick()
                }
                dragOffset = drag.translation
                guard let from = places[i] else { return }
                let at = CGPoint(x: from.x + drag.translation.width, y: from.y + drag.translation.height)
                let target = places
                    .filter { $0.key != i && canArrange($0.key) }
                    .map { (seat: $0.key, d: hypot($0.value.x - at.x, $0.value.y - at.y)) }
                    .filter { $0.d < reach }
                    .min { $0.d < $1.d }?.seat
                if target != dropOn {
                    dropOn = target
                    if target != nil { Haptics.shared.tick() }
                }
            }
            .onEnded { _ in
                if let to = dropOn {
                    Sound.shared.play(ArtName.Sound.sfxPop)
                    model.tips.used("lobby.swapSeats")
                    session.send(.swapSeats(i, to))
                }
                dropOn = nil
                withAnimation(.spring(response: 0.35, dampingFraction: 0.8).paced) {
                    dragging = nil
                    dragOffset = .zero
                }
            }
    }

    private func cushionButton(_ i: Int, _ seat: SeatView, width: CGFloat) -> some View {
        Button {
            tapSeat(i)
        } label: {
            Cushion(seat: seat, index: i, width: width, name: room.map { SeatInfo.name($0, i) } ?? "",
                    ribbon: table?.lobbyRibbon(i), swapping: swapFrom == i || dropOn == i)
        }
        .buttonStyle(.plain)
        .wiggle(trigger: wiggles[.seat(i), default: 0])
        .pop(trigger: seat.kind)
        .accessibilityLabel(seatLabel(seat))
        .accessibilityValue(table?.lobbyRibbon(i).map { Text(BirdScene.teamWords($0)) } ?? Text(verbatim: ""))
        .accessibilityHint(seatHint(seat))
        .accessibilityIdentifier("lobby.seat.\(i)")
        .accessibilityActions {
            if canArrange(i) {
                Button(String(localized: "Swap seats", comment: "VoiceOver action on a lobby seat (host): trade it with another seat")) { startSwap(i) }
            }
        }
        // The seat tip points at the first open cushion; the arranging tip at the host's own cat.
        .tipTarget(i == firstOpenSeat ? "lobby.openSeat" : i == arrangeTipSeat ? "lobby.arrange" : nil)
    }

    /// Where the arranging tip points: the host's own cat, once three or more cats are at the table.
    private var arrangeTipSeat: Int? {
        guard canArrangeAny, let room, room.seats.filter({ $0.kind == .human || $0.kind == .bot }).count >= 3 else { return nil }
        return room.seats.firstIndex { $0.yours }
    }

    private func startSwap(_ i: Int) {
        menuSeat = nil
        model.tips.used("lobby.swapSeats")
        swapFrom = i
    }

    private func seatLabel(_ seat: SeatView) -> Text {
        switch seat.kind {
        case .human:
            let name = seat.person?.name ?? ""
            let presence: Text = switch seat.presence {
            case .away: Text("away")
            case .asleep: Text("asleep")
            default: Text("awake")
            }
            return seat.yours
                ? Text("\(name), on this phone, \(presence)")
                : Text("\(name), on another phone, \(presence)")
        case .bot: return Text("House Cat bot")
        case .open: return Text("Open seat")
        case .closed: return Text("Closed seat")
        }
    }

    private func seatHint(_ seat: SeatView) -> Text {
        switch seat.kind {
        case .human where seat.yours: Text("Swap or stand up")
        case .human: Text("")
        case .open where !seated, .bot where !seated: Text("Sit here")
        default: Text("Seat options", comment: "VoiceOver hint: a lobby seat opens its menu")
        }
    }

    // MARK: Birdwatch's rule set

    /// The three rule sets: the host taps one (the server keeps it on the table), everyone else
    /// sees which the host picked.
    private var rulePills: some View {
        let host = room?.youAreHost == true && interactive
        return BirdRulesPills(rules: $rules, enabled: host) { next in
            lastTapped = .rules
            model.tips.used("lobby.rules")
            session.send(.setOptions(RoomOptions(rules: next)))
        }
        .wiggle(trigger: wiggles[.rules, default: 0])
        .tipTarget(host ? "lobby.rules" : nil)
    }

    // MARK: Toy Tumble's House Cats

    /// Easy or Quick: the host taps one, everyone else sees which.
    private var catsPills: some View {
        let host = room?.youAreHost == true && interactive
        return TumbleCatsPills(cats: $cats, enabled: host) { next in
            lastTapped = .rules
            model.tips.used("lobby.rules")
            session.send(.setOptions(RoomOptions(cats: next)))
        }
        .wiggle(trigger: wiggles[.rules, default: 0])
    }

    // MARK: Cat Tower's length

    /// 3 levels or all 10: the host taps one, everyone else sees which. Over Start, as it is what
    /// Start deals.
    private var lengthPills: some View {
        ChoicePills(
            options: [Rules.shortLevels, Rules.phases.count], picked: $levels,
            enabled: room?.youAreHost == true && interactive, words: TowerWords.length,
            id: "lobby.length", optionID: { String($0) }
        ) { next in
            session.send(.setOptions(RoomOptions(levels: next)))
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: 300)
    }

    // MARK: start

    /// Under the rug: what the table is waiting for in words (nothing when it's ready), the ways
    /// to fill the next seat, and the big Start pill.
    @ViewBuilder private var startRow: some View {
        if let table {
            VStack(spacing: 10) {
                // A kitten's turn alerts, asked of the grown-up at this table (launch review): in the
                // column over the status, so it never covers the status or the seat controls.
                KittenTablePromptView(session: session)
                if !table.canStart {
                    Text(verbatim: LobbyCopy.status(table))
                        .font(.system(.subheadline, design: .rounded, weight: .heavy))
                        .foregroundStyle(.white)
                        .multilineTextAlignment(.center)
                        .lineLimit(3)
                        .minimumScaleFactor(0.8)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 7)
                        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Palette.ink.opacity(0.78)))
                        .padding(.horizontal, 16)
                        .wiggle(trigger: wiggles[.start, default: 0])
                        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
                        .accessibilityIdentifier("lobby.status")
                        .transition(.scale.combined(with: .opacity))
                }
                if seated {
                    seatControls(table)
                    if table.room.isCatTower { lengthPills }
                    let ready = table.startLit
                    // Waiting: a muted violet pill, never a desaturated orange (that reads beige).
                    // Ready: hot orange with a white rim around the gold play icon so it reads.
                    PillButton(
                        icon: ArtName.iconPlay,
                        color: ready ? Palette.orange : Palette.violet.mix(with: Palette.night, by: 0.45),
                        size: .large, width: 300, iconOutline: ready ? .white : nil,
                        title: String(localized: "Start", comment: "Lobby: the pill that deals the game"),
                        accessibilityLabel: "Start"
                    ) {
                        start()
                    }
                    .groupOpacity(ready ? 1 : 0.8)
                    .shadow(color: ready ? Palette.orange.opacity(0.8) : .clear, radius: 14)
                    .wiggle(trigger: wiggles[.start, default: 0])
                    .accessibilityValue(table.canStart ? Text("") : Text(verbatim: LobbyCopy.status(table)))
                    .accessibilityIdentifier("lobby.start")
                    // With the host's tray up, its tip goes first: the bubble over Start would
                    // cover the tray, and a lit Start says what it does.
                    .tipTarget(table.canStart && !hostTray(table) ? "lobby.startReady" : nil)
                    .transition(.scale.combined(with: .opacity))
                }
            }
            .animation(.spring(duration: 0.35, bounce: 0.3).paced, value: table.canStart)
        } else {
            Color.clear.frame(height: PillSize.large.height + 6)
        }
    }

    /// The host's tray of ways to fill the next free seat, Show on TV at its end. Anyone else
    /// seated (or a host with every seat filled) gets small pills instead: "Add a player" (the
    /// seat menu for the next free seat) while one is free, and Show on TV.
    @ViewBuilder private func seatControls(_ table: TableModel) -> some View {
        if let seat = table.seatToAdd, hostTray(table) {
            AddPlayerTray(
                sharesLinks: model.limits.sharesLinks, scanning: showQR, passAndPlay: !table.oneSeatPerDevice,
                wiggles: { wiggles[$0, default: 0] },
                onTV: {
                    Haptics.shared.tick()
                    showOnTV()
                }
            ) { way in
                add(way, seat: seat)
            }
            .tipTarget("lobby.add")
        } else {
            let seat = table.seatToAdd
            HStack(spacing: 12) {
                if let seat {
                    PillButton(
                        icon: ArtName.iconPlus, color: Palette.teal, size: .small, width: 172,
                        title: String(localized: "Add a player", comment: "Lobby: opens the choices for the next free seat"),
                        accessibilityLabel: "Add a player"
                    ) {
                        lastTapped = .add
                        model.tips.used("lobby.add")
                        menuSeat = seat
                    }
                    .wiggle(trigger: wiggles[.add, default: 0])
                    .accessibilityIdentifier("lobby.add")
                    .tipTarget("lobby.add")
                }
                PillButton(
                    icon: ArtName.iconTV, color: Palette.violet, size: .small, width: seat == nil ? 220 : 172,
                    title: AddPlayerTray.tvLabel, accessibilityLabel: "Show on TV"
                ) {
                    showOnTV()
                }
                .accessibilityIdentifier("lobby.tv")
            }
        }
    }

    private func showOnTV() {
        model.showOnTV(code: session.code)
    }

    /// The host's tray shows: this phone is the host and a seat is free.
    private func hostTray(_ table: TableModel) -> Bool {
        room?.youAreHost == true && table.seatToAdd != nil
    }

    /// One of the tray's ways, for `seat` (the next free one).
    private func add(_ way: AddPlayerTray.Way, seat: Int) {
        model.tips.used("lobby.add")
        switch way {
        case .room:
            toggleQR()
        case .away:
            lastTapped = .share
            model.tips.used("lobby.share")
            openASeat()
            sharing = true
        case .here:
            lastTapped = .here
            picker = .claim(seat)
        case .bot:
            lastTapped = .bot
            Haptics.shared.tick()
            Sound.shared.play(ArtName.Sound.sfxPop)
            session.send(.configure(seat: seat, kind: .bot))
        }
    }

    private func start() {
        guard let table else { return }
        swapFrom = nil
        lastTapped = .start
        model.tips.used("lobby.start")
        if table.canStart {
            showQR = false
            session.send(.start)
            return
        }
        // Enough cats, but seats still open: offer to close them and deal.
        if table.startClosingOpenSeats != nil {
            confirmingStart = true
            return
        }
        // Not enough cats. The status line says so; it and the seats that could take one wiggle.
        var blocking = table.blockingSeats
        if blocking.isEmpty, let room {
            blocking = room.seats.indices.filter { room.seats[$0].kind == .closed }
        }
        for s in blocking { wiggles[.seat(s), default: 0] += 1 }
        wiggles[.start, default: 0] += 1
        UIAccessibility.post(notification: .announcement, argument: LobbyCopy.status(table))
        Haptics.shared.thump()
        Sound.shared.play(ArtName.Sound.sfxNope)
    }

    // MARK: seat actions

    private func tapSeat(_ i: Int) {
        guard let room, room.seats.indices.contains(i) else { return }
        lastTapped = .seat(i)
        model.tips.used("lobby.seat")
        let seat = room.seats[i]
        Haptics.shared.tick()
        // Picking the second seat of a swap: any seat in play.
        if let from = swapFrom {
            guard seat.kind != .closed else { return nope() }
            swapFrom = nil
            guard from != i else { return }
            Sound.shared.play(ArtName.Sound.sfxPop)
            session.send(.swapSeats(from, i))
            return
        }
        // The host can swap any seat (play order and Birdwatch's teams follow seats), someone
        // else's cat too.
        if canArrange(i), seat.kind == .human, !seat.yours {
            Sound.shared.play(ArtName.Sound.sfxPop)
            menuSeat = i
            return
        }
        switch seat.kind {
        case .human:
            if seat.yours {
                Sound.shared.play(ArtName.Sound.sfxPop)
                menuSeat = i
            } else {
                // Someone else's cat: just a happy wiggle.
                wiggles[.seat(i), default: 0] += 1
                Sound.shared.play(ArtName.Sound.sfxPop)
            }
        case .open where !seated, .bot where !seated:
            // Not at the table yet: one tap sits the owner here (a House Cat gives up its seat).
            if let owner = model.people.owner {
                Sound.shared.play(ArtName.Sound.sfxPop)
                session.send(.claim(seat: i, person: owner))
            }
        case .open, .closed, .bot:
            if seated {
                menuSeat = i
            } else {
                // Only a seated phone can change seats.
                nope()
            }
        }
    }

    /// The seat menu's heading: what the seat is now.
    private func seatTitle(_ i: Int, _ seat: SeatView) -> String {
        switch seat.kind {
        case .human, .bot: room.map { SeatInfo.name($0, i) } ?? ""
        case .open: String(localized: "Open seat", comment: "Seat menu heading: a seat anyone can take")
        case .closed: String(localized: "Closed seat", comment: "Seat menu heading: a seat nobody can take")
        }
    }

    private func menuItems(_ i: Int, _ seat: SeatView) -> [SeatMenuItem] {
        var swap: [SeatMenuItem] = []
        if canArrange(i) {
            swap = [SeatMenuItem(
                id: "swapSeats", icon: ArtName.iconSwap, color: Palette.lime,
                label: String(localized: "Swap seats", comment: "Lobby seat menu (host): trade this seat with another; play order and teams follow seats")
            ) {
                startSwap(i)
            }]
        }
        if seat.kind == .human, !seat.yours { return swap }
        return swap + baseItems(i, seat)
    }

    private func baseItems(_ i: Int, _ seat: SeatView) -> [SeatMenuItem] {
        if seat.kind == .human {
            return [
                SeatMenuItem(
                    id: "swap", icon: ArtName.iconSwap, color: Palette.sky,
                    label: String(localized: "Swap player", comment: "Seat menu: swap the person in this seat")
                ) {
                    menuSeat = nil
                    picker = .swap(i)
                },
                SeatMenuItem(
                    id: "leave", icon: ArtName.iconLeave, color: Palette.magenta,
                    label: String(localized: "Stand up", comment: "Seat menu: leave this seat")
                ) {
                    menuSeat = nil
                    session.send(.leave(seat: i))
                },
            ]
        }
        var items: [SeatMenuItem] = [
            SeatMenuItem(
                id: "invite", icon: ArtName.iconShare, color: Palette.sky,
                label: String(localized: "Invite", comment: "Seat menu: open the seat and share the table's link")
            ) {
                menuSeat = nil
                if seat.kind != .open { session.send(.configure(seat: i, kind: .open)) }
                lastTapped = .share
                sharing = true
            },
            SeatMenuItem(
                id: "here", icon: ArtName.badgePhone, color: Palette.teal,
                label: String(localized: "Pass and play", comment: "Seat menu: someone else plays this seat on this same phone")
            ) {
                menuSeat = nil
                picker = .claim(i)
            },
        ]
        if !model.limits.sharesLinks { items.removeAll { $0.id == "invite" } }
        // Toy Tumble: each person plays on their own device.
        if isTumble { items.removeAll { $0.id == "here" } }
        if seat.kind != .bot {
            items.append(SeatMenuItem(
                id: "bot", icon: ArtName.badgeBot, color: Palette.orange,
                label: String(localized: "Add House Cat", comment: "Seat menu: put the computer player in this seat")
            ) {
                menuSeat = nil
                session.send(.configure(seat: i, kind: .bot))
            })
        }
        if seat.kind != .open {
            items.append(SeatMenuItem(
                id: "open", icon: ArtName.iconPlus, color: Palette.lime,
                label: String(localized: "Open seat", comment: "Seat menu: let someone with the code take this seat")
            ) {
                menuSeat = nil
                session.send(.configure(seat: i, kind: .open))
            })
        }
        if seat.kind != .closed {
            items.append(SeatMenuItem(
                id: "remove", icon: ArtName.iconRemove, color: Palette.magenta,
                label: String(localized: "Close seat", comment: "Seat menu: nobody plays this seat")
            ) {
                menuSeat = nil
                session.send(.configure(seat: i, kind: .closed))
            })
        }
        return items
    }

    private func personPicker(_ target: PickerTarget) -> some View {
        let seatedIDs = Set(room?.seats.compactMap(\.person?.id) ?? [])
        let local = ([model.people.owner].compactMap { $0 } + model.people.others).filter { !seatedIDs.contains($0.id) }
        return PersonPicker(
            people: local, ownerID: model.people.owner?.id,
            onPick: { seat($0, target) },
            kittenDevice: model.ageBand == .kitten,
            onCreate: { name, cat, band in seat(model.addPerson(name: name, cat: cat, band: band), target) },
            onClose: { picker = nil })
    }

    /// Seats `person` (a pass-and-play local) for the picker's target.
    private func seat(_ person: Person, _ target: PickerTarget) {
        picker = nil
        lastTapped = .seat(target.seat)
        switch target {
        case .claim(let s):
            if let kind = room?.seats[s].kind, kind != .open {
                session.send(.configure(seat: s, kind: .open))
            }
            session.send(.claim(seat: s, person: person))
        case .swap(let s):
            session.send(.leave(seat: s))
            session.send(.claim(seat: s, person: person))
        }
        Sound.shared.play(ArtName.Sound.sfxPop)
    }

    // MARK: helpers

    /// A lobby message was refused: wiggle whatever was tapped last.
    private func nope() {
        if let lastTapped { wiggles[lastTapped, default: 0] += 1 }
        Haptics.shared.thump()
        Sound.shared.play(ArtName.Sound.sfxNope)
    }

    /// The cat in the share sheet header: mine when I'm the host, else the first seated cat.
    private var hostCat: Int {
        let mine = room?.seats.first { $0.yours && $0.person != nil }?.person?.cat
        let first = room?.seats.first { $0.kind == .human }?.person?.cat
        let fallback = model.people.owner?.cat ?? 0
        return (room?.youAreHost == true ? mine : first) ?? mine ?? fallback
    }

    private func spelled(_ code: String) -> String {
        code.map(String.init).joined(separator: " ")
    }
}

/// The lobby's words: what the table is waiting for, and what to do about it.
enum LobbyCopy {
    static func status(_ table: TableModel) -> String {
        let players = table.playerCount
        switch table.startBlock {
        case nil:
            return String(localized: "Ready: \(players) players.", comment: "Lobby status: the game can start; the number is 2 to 6")
        case .notSeated:
            return table.blockingSeats.isEmpty
                ? String(localized: "No open seat.", comment: "Lobby status: this phone has no seat and none is open")
                : String(localized: "Tap an open seat.", comment: "Lobby status: this phone has no seat yet")
        case .openSeats(let open, let players) where players >= table.neededPlayers:
            return open == 1
                ? String(localized: "Waiting for 1 seat.", comment: "Lobby status: one seat still open, enough players to start without it")
                : String(localized: "Waiting for \(open) seats.", comment: "Lobby status: several seats still open, enough players to start without them")
        case .openSeats:
            return String(localized: "Needs \(table.neededPlayers) players.", comment: "Lobby status: too few at the table with a seat open; 2, or 4 for Birdwatch")
        case .notEnoughPlayers(_, let needed):
            return String(localized: "Needs \(needed) players.", comment: "Lobby status: too few at the table with no open seat; 2, or 4 for Birdwatch")
        case .offline(let seats):
            return seats.count == 1 ? TumbleWords.waiting(for: SeatInfo.name(table.room, seats[0])) : TumbleWords.waiting(count: seats.count)
        }
    }
}

/// "Start with 3 players?": Start was tapped while seats were still open. Starting closes them.
private struct StartConfirm: View {
    let players: Int
    let open: Int
    let onStart: () -> Void
    let onWait: () -> Void

    var body: some View {
        ZStack {
            Palette.ink.opacity(0.55)
                .ignoresSafeArea()
                .contentShape(Rectangle())
                .onTapGesture(perform: onWait)
                .accessibilityHidden(true)
            VStack(spacing: 12) {
                Text("Start with \(players) players?", comment: "Start confirmation title; the number is 2 to 5")
                    .font(.system(.title3, design: .rounded, weight: .black))
                    .foregroundStyle(Palette.violet)
                    .multilineTextAlignment(.center)
                    .accessibilityAddTraits(.isHeader)
                Text(open == 1
                    ? String(localized: "The open seat closes.", comment: "Start confirmation: one open seat")
                    : String(localized: "\(open) open seats close.", comment: "Start confirmation: several open seats"))
                    .font(.system(.body, design: .rounded, weight: .bold))
                    .foregroundStyle(Palette.ink)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                PillButton(
                    icon: ArtName.iconPlay, color: Palette.orange, size: .medium, width: 250, iconOutline: .white,
                    title: String(localized: "Start now", comment: "Start confirmation: close the open seats and deal"),
                    accessibilityLabel: "Start now", action: onStart)
                    .accessibilityIdentifier("lobby.start.confirm")
                PillButton(
                    icon: nil, color: Palette.sky, size: .small, width: 250,
                    title: String(localized: "Keep waiting", comment: "Start confirmation: don't start yet"),
                    accessibilityLabel: "Keep waiting", action: onWait)
                    .accessibilityIdentifier("lobby.start.wait")
            }
            .padding(20)
            .frame(maxWidth: 330)
            .background(
                RoundedRectangle(cornerRadius: 28, style: .continuous).fill(.white)
                    .shadow(color: Palette.ink.opacity(0.5), radius: 0, x: 0, y: 6))
            .overlay(RoundedRectangle(cornerRadius: 28, style: .continuous).strokeBorder(Palette.ink, lineWidth: 4))
            .padding(.horizontal, 20)
            .dynamicTypeSize(...DynamicTypeSize.accessibility2)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("lobby.start.sheet")
        .accessibilityAction(.escape, onWait)
    }
}

/// One cushion and whoever sits on it.
struct Cushion: View {
    let seat: SeatView
    let index: Int
    let width: CGFloat
    /// The person's name, or the bot's; shown on a pill under the cat.
    var name = ""
    /// Birdwatch: the team ribbon under the name.
    var ribbon: BirdTableModel.Ribbon?
    /// Birdwatch: this seat is the first of a swap.
    var swapping = false

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var pulse = false

    private var color: Color { Palette.playerRings[index % Palette.playerRings.count] }
    private var height: CGFloat { width * 0.56 }

    var body: some View {
        ZStack {
            pillow
            occupant
        }
        .frame(width: width, height: width * 1.15, alignment: .bottom)
        .overlay {
            if swapping {
                RoundedRectangle(cornerRadius: 20).strokeBorder(Palette.lime, style: StrokeStyle(lineWidth: 4, dash: [8, 6]))
                    .padding(-6)
            }
        }
        .contentShape(Rectangle())
    }

    @ViewBuilder private var pillow: some View {
        if seat.kind == .closed {
            // The spot to add the next player, inside the ring: dark enough to read on the rug.
            Ellipse()
                .fill(Palette.ink.opacity(0.45))
                .overlay(Ellipse().strokeBorder(.white.opacity(0.8), style: StrokeStyle(lineWidth: 4, lineCap: .round, dash: [3, 10])))
                .frame(width: width, height: height)
                .frame(maxHeight: .infinity, alignment: .bottom)
        } else {
            ZStack {
                Ellipse()
                    .fill(color.mix(with: Palette.ink, by: 0.45))
                    .offset(y: 6)
                Ellipse()
                    .fill(LinearGradient(
                        colors: [color.mix(with: .white, by: 0.3), color, color.mix(with: Palette.ink, by: 0.2)],
                        startPoint: .top, endPoint: .bottom))
                Ellipse()
                    .fill(color.mix(with: Palette.ink, by: 0.3))
                    .frame(width: width * 0.62, height: height * 0.5)
                    .offset(y: -height * 0.06)
                Capsule()
                    .fill(.white.opacity(0.45))
                    .frame(width: width * 0.3, height: height * 0.1)
                    .offset(x: -width * 0.22, y: -height * 0.3)
            }
            .overlay(Ellipse().strokeBorder(Palette.ink, lineWidth: 4))
            .frame(width: width, height: height)
            .frame(maxHeight: .infinity, alignment: .bottom)
        }
    }

    @ViewBuilder private var occupant: some View {
        switch seat.kind {
        case .human:
            cat(seat.person?.cat ?? 0, pose: pose, badge: seat.yours ? ArtName.badgePhone : ArtName.badgeRemote)
                .overlay(alignment: .bottom) { nameTag }
        case .bot:
            cat(3, pose: .idle, badge: ArtName.badgeBot)
                .overlay(alignment: .bottom) { nameTag }
        case .open:
            Circle()
                .fill(LinearGradient(
                    colors: [Palette.violet.mix(with: .white, by: 0.3), Palette.violet],
                    startPoint: .top, endPoint: .bottom))
                .overlay(Circle().strokeBorder(Palette.ink, lineWidth: 4))
                .overlay { Image(ArtName.iconPlus).resizable().scaledToFit().padding(9) }
                .frame(width: width * 0.42, height: width * 0.42)
                .scaleEffect(reduceMotion ? 1 : (pulse ? 1.12 : 0.94))
                .groupOpacity(reduceMotion && pulse ? 0.7 : 1)
                .frame(maxHeight: .infinity, alignment: .bottom)
                .padding(.bottom, height * 0.3)
                .onAppear {
                    withAnimation(.easeInOut(duration: 0.6).repeatForever(autoreverses: true).paced) { pulse = true }
                }
        case .closed:
            EmptyView()
        }
    }

    private var nameTag: some View {
        NameTag(name, maxWidth: max(width * 1.5, 112))
            .overlay(alignment: .bottom) {
                if let ribbon {
                    Capsule().fill(BirdArt.ribbonColor(ribbon))
                        .overlay(Capsule().strokeBorder(Palette.ink, lineWidth: 2))
                        .frame(height: 8)
                        .padding(.horizontal, 4)
                        .offset(y: 7)
                        .accessibilityHidden(true)
                }
            }
            .offset(y: 20)
    }

    private var pose: CatPose {
        switch seat.presence {
        case .awake: .awake
        case .away: .away
        case .asleep: .asleep
        case nil: .idle
        }
    }

    private func cat(_ cat: Int, pose: CatPose, badge: String) -> some View {
        Image(ArtName.cat(cat, pose))
            .resizable()
            .scaledToFit()
            .frame(width: width * 0.9, height: width * 0.9)
            .shadow(color: Palette.ink.opacity(0.35), radius: 0, x: 0, y: 4)
            .overlay(alignment: .bottomTrailing) {
                Image(badge)
                    .resizable()
                    .scaledToFit()
                    .frame(width: 30, height: 30)
                    .offset(x: 6, y: 2)
            }
            .frame(maxHeight: .infinity, alignment: .bottom)
            .padding(.bottom, height * 0.35)
    }
}
