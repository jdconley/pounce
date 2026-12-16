import Foundation

/// The screens that carry tips about the app itself (not the game's rules, which `CoachTip`
/// teaches on the Cat Tower table). One screen hosts tips at a time: the one on top.
public enum TipScreen: String, CaseIterable, Codable, Sendable {
    case home, lobby, tableMenu, pounce, us, gear, tiles
    /// Birdwatch's table: its first hands teach the bid sign, dimmed cards, trump and the partner.
    case birdwatch
    /// Toy Tumble's table: moving, turning, dropping, then tricks and junk as they first come up.
    case tumble
    /// Cat Tower's table (so far only while a TV shows it: the Cards/Table switch). The tile game's
    /// table is `tiles`.
    case table
    /// The Daily Dish screen (daily games design §7).
    case dish
    /// Purrtrait's phone: the word pick, the easel, Got it, and a guesser's "Look at the TV".
    case purrtrait
    /// A daily puzzle being played (the host around a game's board).
    case daily
}

/// What makes a tip worth showing, beyond its control being on screen.
public indirect enum TipTrigger: Hashable, Sendable {
    /// The control it points at is on screen (every tip needs that anyway).
    case visible
    /// The app has been opened at least this many times on this phone.
    case opens(Int)
    /// This person has seen or learned that tip already.
    case after(UITip)
    /// This person hasn't seen or learned that tip yet (a twin taught on another screen).
    case unseen(UITip)
    /// Something happened this session (`TipEvent`).
    case event(TipEvent)
    /// Never a bubble: its screen shows it as a line of its own, once (`TipCenter.line`).
    case line
    case all([TipTrigger])

    func holds(_ facts: TipFacts, seen: Set<UITip>) -> Bool {
        switch self {
        case .visible: true
        case .opens(let n): facts.opens >= n
        case .after(let tip): seen.contains(tip)
        case .unseen(let tip): !seen.contains(tip)
        case .event(let event): facts.events.contains(event)
        case .line: false
        case .all(let triggers): triggers.allSatisfy { $0.holds(facts, seen: seen) }
        }
    }
}

/// Things the app tells the tips about as they happen.
public enum TipEvent: String, Hashable, Codable, Sendable {
    /// A game ended at a table on this phone.
    case gameOver
    /// Toy Tumble: this player pocketed a trick for the first time this session.
    case tumbleTrick
    /// Toy Tumble: junk started waiting in this player's meter.
    case tumbleJunk
}

/// Who a tip is for. Nil means anyone.
public struct TipAudience: Hashable, Sendable {
    public var bands: Set<AgeBand>?
    /// True: only on a phone several people share. False: only on a phone with one person.
    public var passAndPlay: Bool?

    public init(bands: Set<AgeBand>? = nil, passAndPlay: Bool? = nil) {
        self.bands = bands
        self.passAndPlay = passAndPlay
    }

    public static let anyone = TipAudience()

    func includes(_ facts: TipFacts) -> Bool {
        if let bands, !bands.contains(facts.band ?? .adult) { return false }
        if let passAndPlay, passAndPlay != facts.passAndPlay { return false }
        return true
    }
}

/// One rule for one UI tip: where it shows, what it points at, when, for whom, and what use of
/// the app shows it is already learned.
public struct UITipRule: Sendable {
    public let screen: TipScreen
    /// The tip anchor (the same string as the control's accessibility identifier).
    public let anchor: String
    /// Higher shows first when several tips fit.
    public let priority: Int
    public let trigger: TipTrigger
    public let audience: TipAudience
    /// Controls whose use teaches this tip (`TipCenter.used`), shown or not. The anchor always counts.
    public let learnedBy: Set<String>
}

/// The tips that teach the app's own controls. The raw value is what `tutorial.json` keeps; the
/// "ui." prefix keeps them apart from the game's tips.
public enum UITip: String, CaseIterable, Codable, Sendable {
    // Home
    case homeShelf = "ui.home.shelf"
    case homePractice = "ui.home.practice"
    case homeJoin = "ui.home.join"
    case homeTables = "ui.home.tables"
    case homeArchive = "ui.home.archive"
    case homeRules = "ui.home.rules"
    case homeStreak = "ui.home.streak"
    case homeInvite = "ui.home.invite"
    case homeGift = "ui.home.gift"
    case homePeople = "ui.home.people"
    case homeUpdate = "ui.home.update"
    // The lobby
    case lobbySeat = "ui.lobby.seat"
    case lobbyAdd = "ui.lobby.add"
    case lobbyShare = "ui.lobby.share"
    case lobbyStart = "ui.lobby.start"
    case lobbyArrange = "ui.lobby.arrange"
    // The table's paw menu
    case menuLook = "ui.menu.look"
    case menuMove = "ui.menu.move"
    // Pounce, Us, settings
    case pouncePick = "ui.pounce.pick"
    case usBell = "ui.us.bell"
    case usTrophies = "ui.us.trophies"
    case gearAlerts = "ui.gear.alerts"
    // The tile game's table
    case tilesMeter = "ui.tiles.meter"
    case tilesPlay = "ui.tiles.play"
    case tilesDraw = "ui.tiles.draw"
    case tilesSort = "ui.tiles.sort"
    case tilesUndo = "ui.tiles.undo"
    case tilesHint = "ui.tiles.hint"
    case tilesLoupe = "ui.tiles.loupe"
    // A table a TV shows: the Cards/Table switch, on Cat Tower's table and on the tile game's
    case tableView = "ui.table.view"
    case tilesView = "ui.tiles.view"
    // The Daily Dish: its first visit
    case dishFirst = "ui.dish.first"
    // Nine Lives: the first life gone, to a miss or a hint
    case nineLivesCost = "ui.nineLives.cost"
    // Nine Lives: Pencil, the first time it goes on
    case nineLivesPencil = "ui.nineLives.pencil"
    // Birdwatch: the lobby's rule sets, then the table's first hands (design §5.8)
    case lobbyRules = "ui.lobby.rules"
    case birdSign = "ui.bird.sign"
    case birdDimmed = "ui.bird.dimmed"
    case birdTrump = "ui.bird.trump"
    case birdPartner = "ui.bird.partner"
    case birdLast = "ui.bird.last"
    // Toy Tumble's table (design §5.8): the controls, then tricks and junk when they first come
    case tumbleDrag = "ui.tumble.drag"
    case tumbleTap = "ui.tumble.tap"
    case tumbleFlick = "ui.tumble.flick"
    case tumbleTrick = "ui.tumble.trick"
    case tumbleJunk = "ui.tumble.junk"
    // Purrtrait (spec §11.4): the shelf's card, the first word pick, the easel, Got it, and a
    // guesser's phone.
    case purrShelf = "ui.purr.shelf"
    case purrPick = "ui.purr.pick"
    case purrEasel = "ui.purr.easel"
    case purrGotIt = "ui.purr.gotIt"
    case purrLook = "ui.purr.look"

    public var rule: UITipRule {
        switch self {
        case .homeShelf: r(.home, "home.play", 100, learnedBy: ["home.newGame"])
        case .homePractice: r(.home, "home.practice", 90, .after(.homeShelf))
        case .homeJoin: r(.home, "home.join", 80, .after(.homeShelf))
        case .homeUpdate: r(.home, "home.update", 98)
        case .homeGift: r(.home, "home.gift", 96)
        case .homeTables: r(.home, "home.tables", 85, learnedBy: ["home.table"])
        // A table that has waited a day: the anchor is on the first idle card.
        case .homeArchive: r(.home, "home.idleTable", 75, .after(.homeTables), learnedBy: ["home.table.archive"])
        case .homeStreak: r(.home, "home.own", 70)
        case .homeInvite: r(.home, "home.add", 65, .all([.after(.homeStreak), .event(.gameOver)]))
        case .homeRules: r(.home, "home.hero", 60, .opens(2), learnedBy: ["settings.rules", "menu.rules"])
        case .homePeople:
            r(.home, "home.people", 50, .opens(3), audience: TipAudience(passAndPlay: false))
        case .lobbyStart: r(.lobby, "lobby.startReady", 100, learnedBy: ["lobby.start"])
        case .lobbyShare: r(.lobby, "lobby.share", 90)
        // The host's tray first: how the next player joins (first-run funnel).
        case .lobbyAdd: r(.lobby, "lobby.add", 95, learnedBy: ["lobby.seat"])
        case .lobbySeat: r(.lobby, "lobby.openSeat", 70, .after(.lobbyAdd), learnedBy: ["lobby.seat", "lobby.add"])
        // The host, three cats in: seats are the table's play order (and Birdwatch's teams), so it
        // comes before Start's tip, to match the real table first. Any swap learns it.
        case .lobbyArrange: r(.lobby, "lobby.arrange", 101, learnedBy: ["lobby.swapSeats"])
        case .menuLook: r(.tableMenu, "menu.look", 80)
        case .menuMove: r(.tableMenu, "menu.move", 70)
        case .pouncePick: r(.pounce, "pounce.tile.0", 100, learnedBy: ["pounce.tile", "pounce.send"])
        case .usBell: r(.us, "us.bell", 100)
        case .usTrophies: r(.us, "us.trophies", 80, .after(.usBell))
        case .gearAlerts:
            r(.gear, "settings.reminder", 100, audience: TipAudience(bands: [.teen, .adult]))
        case .tilesMeter: r(.tiles, "tiles.meter", 100)
        case .tilesPlay: r(.tiles, "tiles.play", 95, learnedBy: ["tiles.turn"])
        case .tilesDraw: r(.tiles, "tiles.draw", 90, learnedBy: ["tiles.turn"])
        // The small buttons say nothing on their own, so they are taught early (JD, 2026-11-13).
        case .tilesSort: r(.tiles, "tiles.sort", 92)
        case .tilesHint: r(.tiles, "tiles.hint", 94)
        case .tilesUndo: r(.tiles, "tiles.undo", 65, .after(.tilesSort), learnedBy: ["tiles.undo"])
        case .tilesLoupe: r(.tiles, "tiles.set", 60, learnedBy: ["tiles.loupe"])
        // The switch shows only while a TV shows the table, so this comes up the first time the
        // phone becomes a controller; tapping either side learns it. One tip on two tables: each
        // game's table hosts its own, and once one is seen the other never shows.
        case .tableView: r(.table, "table.view", 100, .unseen(.tilesView))
        case .tilesView: r(.tiles, "table.view", 101, .unseen(.tableView))
        // The first visit to the Dish: what it is. Playing any puzzle learns it.
        case .dishFirst: r(.dish, "dish.cards", 100, learnedBy: ["dish.play"])
        // Nine Lives' two, each the first time: what costs a life, and what Pencil is for. Lines in
        // the lives' row, since a bubble would cover the keys.
        case .nineLivesCost: r(.daily, "nine-lives.cost", 0, .line)
        case .nineLivesPencil: r(.daily, "nine-lives.pencil", 0, .line)
        // Only the host's pills are live; a tap on one learns it.
        case .lobbyRules: r(.lobby, "lobby.rules", 97, learnedBy: ["lobby.rules"])
        // Birdwatch's table, one at a time as each comes up: a bid, a card you can't play, trump,
        // and (five players, the partner's own hand) the partner mark. Bidding learns the sign,
        // playing a card learns the dimming.
        case .birdSign: r(.birdwatch, "bird.sign", 90, learnedBy: ["bird.bid"])
        case .birdDimmed: r(.birdwatch, "bird.dimmed", 95, learnedBy: ["bird.play"])
        case .birdTrump: r(.birdwatch, "bird.trump", 85)
        case .birdPartner: r(.birdwatch, "bird.partner", 100)
        // The first finished trick, up in the window: putting it away (playing, or a tap) learns it.
        case .birdLast: r(.birdwatch, "bird.last", 88)
        // Toy Tumble's table, one at a time: drag, tap, flick (each learned by doing it), then
        // the tray when a trick is first pocketed, and the meter when junk first waits.
        case .tumbleDrag: r(.tumble, "tumble.box", 90, learnedBy: ["tumble.move"])
        case .tumbleTap: r(.tumble, "tumble.box", 89, .after(.tumbleDrag), learnedBy: ["tumble.turn"])
        case .tumbleFlick: r(.tumble, "tumble.box", 88, .after(.tumbleTap), learnedBy: ["tumble.drop"])
        case .tumbleTrick: r(.tumble, "tumble.tray", 100, .event(.tumbleTrick), learnedBy: ["tumble.use"])
        case .tumbleJunk: r(.tumble, "tumble.meter", 99, .event(.tumbleJunk), learnedBy: ["tumble.block"])
        // A tap on the card says it starts on the TV; the tip says where.
        case .purrShelf: r(.home, "home.game.purrtrait", 55, .after(.homeShelf), learnedBy: ["home.purrtrait"])
        // One at a time, as each comes up: picking learns the pick, a stroke the easel, a tap
        // on a player Got it.
        case .purrPick: r(.purrtrait, "purr.pick", 100, learnedBy: ["purr.pick"])
        case .purrEasel: r(.purrtrait, "purr.easel", 95, learnedBy: ["purr.stroke"])
        case .purrGotIt: r(.purrtrait, "purr.gotIt", 90, .after(.purrEasel), learnedBy: ["purr.gotIt"])
        case .purrLook: r(.purrtrait, "purr.look", 85)
        }
    }

    private func r(
        _ screen: TipScreen, _ anchor: String, _ priority: Int, _ trigger: TipTrigger = .visible,
        audience: TipAudience = .anyone, learnedBy: Set<String> = []
    ) -> UITipRule {
        UITipRule(
            screen: screen, anchor: anchor, priority: priority, trigger: trigger, audience: audience,
            learnedBy: learnedBy.union([anchor]))
    }

    /// The tips a use of `control` teaches: every tip that names it, shown or not.
    public static func learned(by control: String) -> Set<UITip> {
        Set(allCases.filter { $0.rule.learnedBy.contains(control) })
    }
}

/// What the tips know about the moment: who is looking, at which screen, and what is on it.
public struct TipFacts: Equatable, Sendable {
    public var screen: TipScreen
    /// `Person.id` of whoever the screen is for (the owner, or the face-up seat on a table).
    public var person: String
    public var band: AgeBand?
    /// More than one person plays on this phone.
    public var passAndPlay: Bool
    /// App opens on this phone, this one included.
    public var opens: Int
    /// Tip anchors on screen right now.
    public var visible: Set<String>
    public var events: Set<TipEvent>

    public init(
        screen: TipScreen, person: String, band: AgeBand? = nil, passAndPlay: Bool = false, opens: Int = 1,
        visible: Set<String>, events: Set<TipEvent> = []
    ) {
        self.screen = screen
        self.person = person
        self.band = band
        self.passAndPlay = passAndPlay
        self.opens = opens
        self.visible = visible
        self.events = events
    }
}

/// How many UI tips may show: one at a time, a few per screen visit, per session and per day.
public struct TipPacing: Equatable, Sendable {
    public var perVisit: Int
    public var perSession: Int
    public var perDay: Int
    /// Screens that take fewer tips per visit than `perVisit`. Home and the lobby are where a new
    /// player is in a hurry to play: one tip each visit, never three in a row (first-run funnel).
    public var perVisitOn: [TipScreen: Int]

    public init(
        perVisit: Int = 3, perSession: Int = 4, perDay: Int = 6, perVisitOn: [TipScreen: Int] = [.home: 1, .lobby: 1]
    ) {
        self.perVisit = perVisit
        self.perSession = perSession
        self.perDay = perDay
        self.perVisitOn = perVisitOn
    }

    /// How many tips one visit to `screen` may show.
    public func perVisit(on screen: TipScreen) -> Int { perVisitOn[screen] ?? perVisit }

    public static let standard = TipPacing()
}

/// The pure part of UI tips: picks the next one and keeps the counts that pace them. The app
/// supplies the facts, what each person has seen, and today's count from `TipPacingStore`.
public struct TipDirector: Equatable, Sendable {
    public var pacing: TipPacing
    /// The tip up now, and whose it is.
    public private(set) var tip: UITip?
    public private(set) var person: String?
    private var visit: TipScreen?
    private var shownThisVisit = 0
    private var shownThisSession: [String: Int] = [:]

    public init(pacing: TipPacing = .standard) {
        self.pacing = pacing
    }

    /// The best tip for `facts`, ignoring pacing: on this screen, its anchor visible, triggered,
    /// for this person, not seen yet; the highest priority wins, then declaration order.
    public static func candidate(_ facts: TipFacts, seen: Set<UITip>) -> UITip? {
        let fits = UITip.allCases.filter { tip in
            let rule = tip.rule
            return rule.screen == facts.screen && !seen.contains(tip) && facts.visible.contains(rule.anchor)
                && rule.audience.includes(facts) && rule.trigger.holds(facts, seen: seen)
        }
        return fits.max { a, b in
            a.rule.priority != b.rule.priority
                ? a.rule.priority < b.rule.priority
                : UITip.allCases.firstIndex(of: a)! > UITip.allCases.firstIndex(of: b)!
        }
    }

    /// A screen came up: a new visit with its own count.
    public mutating func visit(_ screen: TipScreen) {
        visit = screen
        shownThisVisit = 0
        if let tip, tip.rule.screen != screen { dismiss() }
    }

    /// Feeds the moment. A tip whose anchor left the screen comes down; otherwise, with none up
    /// and room under every limit, the next tip goes up and is returned, to be marked seen.
    /// `today`: tips this person has had today.
    public mutating func update(_ facts: TipFacts, seen: Set<UITip>, today: Int) -> UITip? {
        if visit != facts.screen {
            visit = facts.screen
            shownThisVisit = 0
        }
        if let tip, tip.rule.screen != facts.screen || person != facts.person || !facts.visible.contains(tip.rule.anchor) {
            dismiss()
        }
        guard tip == nil, shownThisVisit < pacing.perVisit(on: facts.screen),
              shownThisSession[facts.person, default: 0] < pacing.perSession, today < pacing.perDay,
              let next = Self.candidate(facts, seen: seen) else { return nil }
        tip = next
        person = facts.person
        shownThisVisit += 1
        shownThisSession[facts.person, default: 0] += 1
        return next
    }

    /// "Got it", a tap on the bubble, or VoiceOver's escape.
    public mutating func dismiss() {
        tip = nil
        person = nil
    }

    /// A control was used: the tips it teaches, to mark learned; the one up comes down if it's one.
    public mutating func used(_ control: String) -> Set<UITip> {
        let learned = UITip.learned(by: control)
        if let tip, learned.contains(tip) { dismiss() }
        return learned
    }

    /// Tips back on, counts back to zero (settings' Reset tips).
    public mutating func reset() {
        dismiss()
        shownThisVisit = 0
        shownThisSession = [:]
    }
}
