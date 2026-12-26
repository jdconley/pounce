import PounceKit
import SwiftUI

/// A row of capsules for a table's option (Cat Tower's length, Toy Tumble's House Cats): the one
/// picked is filled lime. The host taps one; everyone else (`enabled` false) sees which it is.
struct ChoicePills<Option: Hashable>: View {
    let options: [Option]
    @Binding var picked: Option
    var enabled = true
    let words: (Option) -> String
    /// The row's identifier, and each pill's after it: "tumble.cats", "tumble.cats.easy".
    let id: String
    let optionID: (Option) -> String
    var onPick: (Option) -> Void = { _ in }

    var body: some View {
        HStack(spacing: 8) {
            ForEach(options, id: \.self) { option in
                let on = option == picked
                Button {
                    guard enabled, !on else { return }
                    Haptics.shared.tick()
                    withAnimation(.spring(duration: 0.3).paced) { picked = option }
                    onPick(option)
                } label: {
                    Text(verbatim: words(option))
                        .font(.system(.headline, design: .rounded, weight: .black))
                        .foregroundStyle(.white)
                        .lineLimit(1)
                        .minimumScaleFactor(0.6)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 9)
                        .frame(maxWidth: .infinity)
                        .background(
                            Capsule().fill(on ? Palette.lime.mix(with: Palette.ink, by: 0.15) : Palette.ink.opacity(0.55))
                                .overlay(Capsule().strokeBorder(on ? Palette.ink : Palette.lime, lineWidth: 3))
                                .shadow(color: Palette.ink.opacity(on ? 0.6 : 0), radius: 0, x: 0, y: 3))
                        .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .allowsHitTesting(enabled)
                .accessibilityAddTraits(on ? .isSelected : [])
                .accessibilityIdentifier("\(id).\(optionID(option))")
            }
        }
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(id)
    }
}

/// Cat Tower's words for how long a game is.
enum TowerWords {
    static func length(_ levels: Int) -> String {
        String(localized: "\(levels) levels", comment: "Lobby: how many levels a Cat Tower game has, 3 or 10")
    }
}
