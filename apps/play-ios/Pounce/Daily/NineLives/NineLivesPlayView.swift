import PounceKit
import SwiftUI

/// Nine Lives being played: the quilt, the status line, the number row, and Notes, Pencil and
/// Hint (Notes, Erase and Hint on the first rules). While Pencil is on, Clear is where Notes was, so a
/// double tap never reaches Hint. The Daily Dish host draws everything else (the bar, the clock, give up, the end).
///
/// The status line sits between the quilt and the keys, where the eye already is while playing:
/// under the nine rules it holds the nine cat heads (under the older lives rules, three), and "Out of
/// lives" when the last goes; under the first rules it holds "Not quite". Each of the two tips shows
/// there once too, for a moment in the heads' place: a tip never covers a control. The Hint button carries
/// what a hint costs: a cat head (nine), or the hints left (lives).
struct NineLivesPlayView: View {
    @Bindable var model: NineLivesModel
    @Environment(AppModel.self) private var app: AppModel?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// The tip in the heads' place, and what takes it away.
    @State private var line: UITip?
    @State private var lineTime: Task<Void, Never>?

    /// How long a tip shows (reading time, so not paced), and how long the head takes to go first.
    private static let lineShown = Duration.seconds(3), headGoes = Duration.milliseconds(700)

    var body: some View {
        GeometryReader { geo in
            let wide = geo.size.width > geo.size.height * 1.15
            if wide {
                // iPad landscape and the like: the quilt on the left; the status, the keys in a 3
                // by 3 and the tools beside it.
                let side = min(geo.size.height - 40, geo.size.width * 0.6)
                let panel = min(340, geo.size.width - side - 76)
                // The smallest iPad on its side is short: the keys give a little so Hint stays on
                // screen. Nine heads in a row are lower than three big ones.
                let nine = model.hintCostsLife
                let status: CGFloat = nine ? 56 : 80
                let tall = 3 * (PillSize.medium.height + 6) + 2 * 12 + status + 2 * 24
                let keys = min(panel, max(200, geo.size.height - tall - 12))
                HStack(spacing: 36) {
                    grid(side: side)
                    VStack(spacing: 24) {
                        self.status(height: status, heads: 60, words: 28, width: panel, drop: 0)
                        numberPad(columns: 3, width: keys)
                        tools(width: panel, stacked: true, size: .medium)
                    }
                    .frame(width: panel)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                // Phones and iPad portrait: the quilt, the status line, one row of keys, the tools.
                let width = min(geo.size.width - (geo.size.width > 600 ? 64 : 24), 780)
                let keys = (width - 5 * 8) / 9 + 6
                let roomy = width > 600
                let gap: CGFloat = roomy ? 70 : 50
                let pill = roomy ? PillSize.medium : .small
                // The quilt takes what the fixed status row, the keys and the tools leave: in a short
                // window it shrinks rather than push them off screen.
                let side = max(96, min(width, geo.size.height - keys - pill.height - 6 - gap - 40))
                VStack(spacing: 0) {
                    Spacer(minLength: 0)
                    grid(side: side)
                    status(height: gap, heads: roomy ? 48 : 34, words: roomy ? 28 : 22, width: width, drop: model.hintCostsLife ? (roomy ? 6 : 4) : 0)
                    numberPad(columns: 9, width: width)
                    Spacer(minLength: 14).frame(maxHeight: 22)
                    tools(width: width, stacked: false, size: pill)
                    Spacer(minLength: 0)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .sensoryFeedback(.success, trigger: model.isSolved) { _, solved in solved }
        .onChange(of: model.pencilOn) { _, on in
            if on { showLine(.nineLivesPencil) } else { endLine(.nineLivesPencil) }
        }
        .onChange(of: model.pad.pencil) { _, _ in endLine(.nineLivesPencil) }
        .onChange(of: model.board.hinted.count) { _, _ in endLine(.nineLivesPencil) }
        .onDisappear { lineTime?.cancel() }
        .onChange(of: model.missWords) { _, words in
            // It leaves the cell by itself, so VoiceOver hears it now.
            if let words { UIAccessibility.post(notification: .announcement, argument: words) }
        }
        .onChange(of: model.livesLostBump) { _, _ in
            Haptics.shared.nope()
            Sound.shared.play(ArtName.Sound.sfxNope)
            // The heads are back at once to show it; the first time, what costs a life comes after.
            endLine()
            if model.hintCostsLife, !model.outOfLives { showLine(.nineLivesCost, after: Self.headGoes) }
        }
    }

    /// Shows a tip in the heads' place, the first time ever.
    private func showLine(_ tip: UITip, after wait: Duration = .zero) {
        lineTime?.cancel()
        lineTime = Task {
            if wait > .zero { try? await Task.sleep(for: wait) }
            guard !Task.isCancelled, model.live, app?.tips.line(tip) == true else { return }
            withAnimation(.easeOut(duration: 0.15)) { line = tip }
            try? await Task.sleep(for: Self.lineShown)
            guard !Task.isCancelled else { return }
            withAnimation(.easeOut(duration: 0.15)) { line = nil }
        }
    }

    /// The heads are back: `tip`'s time is over, or (nil) any tip's.
    private func endLine(_ tip: UITip? = nil) {
        guard let up = line, tip == nil || tip == up else { return }
        lineTime?.cancel()
        line = nil
    }

    private func grid(side: CGFloat) -> some View {
        NineLivesGrid(board: model.board, clashes: model.clashes, marks: model.marks) { cell in
            Haptics.shared.tick()
            endLine(.nineLivesCost)
            model.tap(cell)
        }
        .frame(width: side, height: side)
            // A container, so each cell keeps its own identifier.
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("nine-lives-grid")
    }

    /// The line between the quilt and the keys. It has its own room, so nothing moves when it
    /// changes. `drop` sets the heads a little lower, off the quilt's lip.
    @ViewBuilder private func status(height: CGFloat, heads: CGFloat, words: CGFloat, width: CGFloat, drop: CGFloat) -> some View {
        ZStack {
            if model.lives {
                LivesRow(left: model.livesLeft, of: model.livesCount, size: min(heads, LivesRow.size(fitting: width, of: model.livesCount)))
                    .scaleEffect(model.outOfLives ? 0.6 : 1)
                    .opacity(model.outOfLives || line != nil ? 0 : 1)
                    .animation(.spring(duration: 0.35, bounce: 0.5).paced, value: model.livesLeft)
                    .shake(trigger: model.livesLostBump)
                    .offset(y: drop)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(Text("Lives left", comment: "VoiceOver: Nine Lives' lives left"))
                    .accessibilityValue(Text("\(model.livesLeft) of \(model.livesCount)", comment: "VoiceOver: lives left, e.g. 8 of 9"))
                    .accessibilityHidden(model.outOfLives)
                    .accessibilityIdentifier("nine-lives-lives")
                banner(String(localized: "Out of lives", comment: "Nine Lives: the last life went, and the run ended"), color: Palette.violet, size: words, shown: model.outOfLives, bump: 0)
                    .accessibilityIdentifier("nine-lives-out")
                if let line, !model.outOfLives {
                    tipLine(line, size: words * 0.82, width: width)
                }
            } else {
                banner(String(localized: "Not quite", comment: "Nine Lives (first rules): the grid is full but something is wrong"), color: Palette.refuse, size: words, shown: model.notQuite, bump: model.notQuiteBump)
                    .accessibilityIdentifier("nine-lives-not-quite")
            }
        }
        .frame(height: height)
        .animation(.spring(duration: 0.4, bounce: 0.35).paced, value: model.outOfLives)
    }

    /// A tip as one row, shrunk to fit, in the heads' place. It takes no taps.
    private func tipLine(_ tip: UITip, size: CGFloat, width: CGFloat) -> some View {
        let pencil = tip == .nineLivesPencil
        return Text(verbatim: UITipCopy.text(tip))
            .font(.system(size: size, weight: .black, design: .rounded))
            .foregroundStyle(pencil ? NineLivesStyle.pencil : .white)
            .lineLimit(1)
            .minimumScaleFactor(0.4)
            .padding(.horizontal, 16)
            .padding(.vertical, 6)
            .background {
                Capsule().fill(pencil ? NineLivesStyle.pencilButton : Palette.violet)
                    .overlay(Capsule().strokeBorder(pencil ? NineLivesStyle.pencil : Palette.ink, style: StrokeStyle(lineWidth: pencil ? 2 : 3, dash: pencil ? [6, 5] : [])))
            }
            .frame(maxWidth: width)
            .compositingGroup()
            .allowsHitTesting(false)
            .transition(.opacity)
            .accessibilityIdentifier("nine-lives-tip")
    }

    private func banner(_ text: String, color: Color, size: CGFloat, shown: Bool, bump: Int) -> some View {
        OutlinedText(text, size: size, fill: .white, outline: Palette.ink, width: 2.5)
            .padding(.horizontal, 18)
            .padding(.vertical, 4)
            .background(Capsule().fill(color).overlay(Capsule().strokeBorder(Palette.ink, lineWidth: 3)))
            .compositingGroup()
            .shake(trigger: bump)
            .scaleEffect(shown ? 1 : 0.6)
            .opacity(shown ? 1 : 0)
            .animation(.spring(duration: 0.3, bounce: 0.4).paced, value: shown)
            .dynamicTypeSize(...DynamicTypeSize.accessibility1)
            .accessibilityHidden(!shown)
    }

    private func numberPad(columns: Int, width: CGFloat) -> some View {
        let gap: CGFloat = columns == 9 ? 5 : 12
        let size = (width - gap * CGFloat(columns - 1)) / CGFloat(columns)
        return LazyVGrid(columns: Array(repeating: GridItem(.fixed(size), spacing: gap), count: columns), spacing: gap) {
            ForEach(1...9, id: \.self) { d in
                padKey(d, size: size)
            }
        }
        .frame(width: width)
        // Faded as one layer when play has stopped.
        .compositingGroup()
        .opacity(model.live ? 1 : 0.45)
    }

    private func padKey(_ d: Int, size: CGFloat) -> some View {
        let done = model.isDone(d) && model.mode == .play
        let tried = model.wasTried(d)
        return Button {
            Haptics.shared.tick()
            Sound.shared.play(ArtName.Sound.sfxTick)
            endLine(.nineLivesCost)
            model.press(d)
        } label: {
            ZStack {
                if model.pencilOn {
                    // Pencil: a digit drawn on dark dashed paper, no paw.
                    PencilPaper(corner: size * 0.24, line: max(2, size * 0.055)).frame(width: size * 0.93, height: size * 0.93)
                    PencilDigit(digit: d, size: size * 0.68)
                } else if model.notesOn {
                    // Notes: a hollow paw, so it reads as a pencil mark.
                    PawShape().fill(Palette.ink.opacity(0.5))
                        .overlay(PawShape().stroke(Palette.yellow, lineWidth: 2.5))
                        .overlay(
                            Text(verbatim: "\(d)")
                                .font(.system(size: size * 0.48, weight: .black, design: .rounded))
                                .foregroundStyle(Palette.yellow)
                                .offset(y: size * 0.13))
                        .frame(width: size, height: size)
                } else {
                    PawTile(digit: d, kind: .mine, size: size)
                }
            }
            // The same box in every mode: nothing below moves when one turns on.
            .frame(width: size, height: size)
            .opacity(done || tried ? 0.35 : 1)
            .compositingGroup()
        }
        .buttonStyle(PressDown())
        .disabled(done || tried || !model.live)
        .accessibilityLabel(Text(verbatim: model.pencilOn ? "Pencil \(d)" : model.notesOn ? "Note \(d)" : "\(d)"))
        .accessibilityIdentifier("nine-lives-key-\(d)")
    }

    private func tools(width: CGFloat, stacked: Bool, size: PillSize) -> some View {
        let w = stacked ? width : (width - 20) / 3
        let layout = stacked ? AnyLayout(VStackLayout(spacing: 12)) : AnyLayout(HStackLayout(spacing: 10))
        return layout {
            if model.pencilOn {
                PillButton(icon: nil, color: Palette.violet, size: size, width: w, title: "Clear", accessibilityLabel: "Clear pencil") {
                    model.clearPencil(animated: !reduceMotion)
                }
                .disabled(!model.live || !model.anyPencil)
                .compositingGroup()
                .opacity(model.anyPencil ? 1 : 0.4)
                .accessibilityIdentifier("nine-lives-clear")
            } else {
                notesButton(width: w, size: size)
            }
            if model.hasPencil {
                PillButton(icon: nil, color: model.pencilOn ? NineLivesStyle.pencilButton : Palette.orange, size: size, width: w, title: "Pencil", accessibilityLabel: "Pencil") {
                    model.togglePencil()
                }
                .overlay {
                    // On: dark, with the pencil's dashed edge, as its cells and keys.
                    if model.pencilOn {
                        Capsule()
                            .strokeBorder(NineLivesStyle.pencil, style: StrokeStyle(lineWidth: 3, dash: [9, 6]))
                            .padding(4)
                            .padding(.bottom, 6)
                            .allowsHitTesting(false)
                    }
                }
                .disabled(!model.live)
                .accessibilityValue(Text(model.pencilOn ? "On" : "Off"))
                .accessibilityIdentifier("nine-lives-pencil")
            } else {
                PillButton(icon: nil, color: Palette.orange, size: size, width: w, title: "Erase", accessibilityLabel: "Erase") {
                    model.erase()
                }
                .disabled(!model.live)
                .accessibilityIdentifier("nine-lives-erase")
            }
            hintButton(width: w, size: size)
        }
        .frame(width: width)
        // Faded as one layer when play has stopped.
        .compositingGroup()
        .opacity(model.live ? 1 : 0.45)
    }

    private func notesButton(width w: CGFloat, size: PillSize) -> some View {
        PillButton(
            icon: nil, color: model.notesOn ? Palette.yellow : Palette.teal, size: size, width: w,
            title: model.notesOn ? "Notes on" : "Notes", accessibilityLabel: "Notes"
        ) { model.toggleNotes() }
        .disabled(!model.live)
        .accessibilityValue(Text(model.notesOn ? "On" : "Off"))
        .accessibilityIdentifier("nine-lives-notes")
    }

    /// Hint, with the cat head it costs (nine), or the hints left on a badge (lives). On the last
    /// life, or with none left, it is spent: faded, and it takes no taps.
    private func hintButton(width: CGFloat, size: PillSize) -> some View {
        let spent = model.lives && model.hintsLeft == 0
        let badge = size.height * 0.56
        let nine = model.hintCostsLife
        return PillButton(
            icon: nil, color: Palette.magenta, size: size, width: width, title: "Hint",
            trailing: nine ? { AnyView(LifeHead(alive: true, size: $0, face: Palette.yellow)) } : nil, accessibilityLabel: "Hint"
        ) {
            Task { await model.hint() }
        }
        .disabled(!model.canHint)
        .accessibilityValue(
            nine ? Text("Costs a life", comment: "VoiceOver: what a hint costs in Nine Lives")
                : model.lives ? Text("\(model.hintsLeft) left", comment: "VoiceOver: Nine Lives' hints left, e.g. 2 left") : Text(verbatim: ""))
        .accessibilityIdentifier("nine-lives-hint")
        .compositingGroup()
        .opacity(spent && model.live ? 0.4 : 1)
        .overlay(alignment: .topTrailing) {
            if model.lives && !nine {
                Text(verbatim: "\(model.hintsLeft)")
                    .font(.system(size: badge * 0.62, weight: .black, design: .rounded))
                    .monospacedDigit()
                    .foregroundStyle(spent ? .white : Palette.ink)
                    .frame(width: badge, height: badge)
                    .background(Circle().fill(spent ? Palette.ink.mix(with: .white, by: 0.3) : Palette.yellow))
                    .overlay(Circle().strokeBorder(Palette.ink, lineWidth: 3))
                    .compositingGroup()
                    .offset(x: badge * 0.28, y: -badge * 0.34)
                    .pop(trigger: model.hintsLeft)
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
            }
        }
    }
}

/// A key that sinks a little while pressed.
private struct PressDown: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.9 : 1)
            .animation(.spring(duration: 0.12, bounce: 0.3).paced, value: configuration.isPressed)
    }
}
