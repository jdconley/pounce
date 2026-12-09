import PounceKit
import StoreKit
import SwiftUI

/// Pounce Pass purchase sheet (teens via Ask to Buy and adults; never shown to kittens).
/// Clean, transparent pricing with zero dark patterns: Yearly (\$39.99), Monthly (\$3.99),
/// Lifetime (\$79.99), Apple Family Sharing included, plus native `.offerCodeRedemption`.
struct PassSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL

    @State private var selected: PassProductID = .yearly
    @State private var showOfferCode = false

    private var pass: PassStore { model.pass }

    var body: some View {
        VStack(spacing: 0) {
            SheetBar(
                title: String(localized: "Pounce Pass", comment: "Pass sheet: title"),
                onBack: nil, backID: "pass.back",
                onClose: { pass.dismissSheet() }, closeID: "pass.close"
            )
            ScrollView {
                VStack(spacing: 18) {
                    header
                    if pass.askSent {
                        askSentCard
                    } else {
                        plans
                        actionButton
                        if let error = pass.errorMessage {
                            Text(verbatim: error)
                                .font(.system(.footnote, design: .rounded, weight: .bold))
                                .foregroundStyle(Palette.magenta)
                                .multilineTextAlignment(.center)
                        }
                        finePrint
                        footerLinks
                    }
                }
                .padding(.horizontal, 18)
                .padding(.top, 10)
                .padding(.bottom, 28)
                .frame(maxWidth: 520)
                .frame(maxWidth: .infinity)
            }
            .scrollBounceBehavior(.basedOnSize)
        }
        .background(Palette.night.ignoresSafeArea())
        .offerCodeRedemption(isPresented: $showOfferCode) { _ in
            Task { await pass.refreshAfterOfferCode() }
        }
        .task {
            if pass.products.isEmpty { await pass.loadProducts() }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("sheet-pass")
    }

    private var header: some View {
        VStack(spacing: 8) {
            OutlinedText(String(localized: "Pounce Pass", comment: "Pass sheet: headline"), size: 30, width: 3)
            Text(
                "All five games, the TV table, and the full Daily Dish. One pass covers your family. Guests always play free.",
                comment: "Pass sheet: value summary"
            )
            .font(.system(.callout, design: .rounded, weight: .semibold))
            .foregroundStyle(.white.opacity(0.9))
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
        }
    }

    private var plans: some View {
        VStack(spacing: 10) {
            planRow(
                id: .yearly,
                title: String(localized: "Yearly", comment: "Pass plan: yearly"),
                price: displayPrice(for: .yearly, fallback: "$39.99 / year"),
                subtitle: String(localized: "Best value · Family Sharing", comment: "Pass plan: yearly subtitle"),
                badge: String(localized: "Best value", comment: "Pass plan: best value badge")
            )
            planRow(
                id: .monthly,
                title: String(localized: "Monthly", comment: "Pass plan: monthly"),
                price: displayPrice(for: .monthly, fallback: "$3.99 / month"),
                subtitle: String(localized: "Cancel anytime · Family Sharing", comment: "Pass plan: monthly subtitle"),
                badge: nil
            )
            planRow(
                id: .lifetime,
                title: String(localized: "Lifetime", comment: "Pass plan: lifetime"),
                price: displayPrice(for: .lifetime, fallback: "$79.99 once"),
                subtitle: String(localized: "Pay once · Family Sharing", comment: "Pass plan: lifetime subtitle"),
                badge: nil
            )
        }
    }

    private func displayPrice(for id: PassProductID, fallback: String) -> String {
        guard let product = pass.product(for: id) else { return fallback }
        switch id {
        case .yearly: return "\(product.displayPrice) / year"
        case .monthly: return "\(product.displayPrice) / month"
        case .lifetime: return "\(product.displayPrice) once"
        }
    }

    private func planRow(id: PassProductID, title: String, price: String, subtitle: String, badge: String?) -> some View {
        let picked = selected == id
        let shape = RoundedRectangle(cornerRadius: 18, style: .continuous)
        return Button {
            Haptics.shared.tick()
            selected = id
        } label: {
            HStack(spacing: 12) {
                Image(systemName: picked ? "checkmark.circle.fill" : "circle")
                    .font(.system(size: 24, weight: .bold))
                    .foregroundStyle(picked ? Palette.orange : .white.opacity(0.5))
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 8) {
                        Text(verbatim: title)
                            .font(.system(.headline, design: .rounded, weight: .black))
                            .foregroundStyle(.white)
                        if let badge {
                            Text(verbatim: badge)
                                .font(.system(.caption2, design: .rounded, weight: .black))
                                .foregroundStyle(Palette.ink)
                                .padding(.horizontal, 8)
                                .padding(.vertical, 3)
                                .background(Capsule().fill(Palette.orange))
                        }
                    }
                    Text(verbatim: subtitle)
                        .font(.system(.footnote, design: .rounded, weight: .semibold))
                        .foregroundStyle(.white.opacity(0.75))
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 8)
                Text(verbatim: price)
                    .font(.system(.callout, design: .rounded, weight: .black))
                    .foregroundStyle(.white)
                    .multilineTextAlignment(.trailing)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 13)
            .background(
                shape.fill(picked ? Palette.violet.opacity(0.65) : Color.white.opacity(0.08))
                    .overlay(shape.strokeBorder(picked ? Palette.orange : Palette.ink, lineWidth: picked ? 3 : 2))
            )
            .compositingGroup()
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("pass.plan.\(id.rawValue)")
    }

    private var actionButton: some View {
        let product = pass.product(for: selected)
        let label: String = switch selected {
        case .lifetime:
            String(localized: "Buy Lifetime", comment: "Pass sheet: buy lifetime button")
        case .yearly, .monthly:
            String(localized: "Continue", comment: "Pass sheet: subscribe button")
        }
        return Button {
            Haptics.shared.tick()
            Task {
                guard let product else {
                    await pass.loadProducts()
                    return
                }
                _ = await pass.purchase(product)
            }
        } label: {
            HStack(spacing: 8) {
                if pass.isBusy {
                    ProgressView().tint(Palette.ink)
                }
                Text(verbatim: product.map { "\(label) — \($0.displayPrice)" } ?? label)
                    .font(.system(.title3, design: .rounded, weight: .black))
                    .foregroundStyle(Palette.ink)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 14)
            .background(
                Capsule().fill(Palette.orange)
                    .overlay(Capsule().strokeBorder(Palette.ink, lineWidth: 3))
                    .shadow(color: Palette.ink.opacity(0.5), radius: 0, x: 0, y: 4)
            )
            .compositingGroup()
        }
        .buttonStyle(.plain)
        .disabled(pass.isBusy)
        .accessibilityIdentifier("pass.buy")
    }

    private var askSentCard: some View {
        VStack(spacing: 12) {
            Image(systemName: "checkmark.seal.fill")
                .font(.system(size: 40))
                .foregroundStyle(Palette.teal)
            Text("Ask sent", comment: "Pass sheet: Ask to Buy pending headline")
                .font(.system(.title3, design: .rounded, weight: .black))
                .foregroundStyle(.white)
            Text("Pounce unlocks as soon as a parent approves.", comment: "Pass sheet: Ask to Buy pending body")
                .font(.system(.callout, design: .rounded, weight: .semibold))
                .foregroundStyle(.white.opacity(0.85))
                .multilineTextAlignment(.center)
            Button {
                pass.dismissSheet()
            } label: {
                Text("OK", comment: "Pass sheet: close button after Ask to Buy")
                    .font(.system(.headline, design: .rounded, weight: .black))
                    .foregroundStyle(Palette.ink)
                    .padding(.horizontal, 28)
                    .padding(.vertical, 10)
                    .background(Capsule().fill(Palette.teal).overlay(Capsule().strokeBorder(Palette.ink, lineWidth: 3)))
            }
            .buttonStyle(.plain)
        }
        .padding(20)
        .frame(maxWidth: .infinity)
        .background(RoundedRectangle(cornerRadius: 20, style: .continuous).fill(Color.white.opacity(0.1)))
    }

    private var finePrint: some View {
        Text(
            selected == .lifetime
                ? String(localized: "One-time purchase. Family Sharing included.", comment: "Pass sheet: lifetime fine print")
                : String(localized: "Family Sharing included. Subscriptions renew automatically unless canceled in iPhone Settings at least 24 hours before renewal.", comment: "Pass sheet: subscription auto-renewal fine print")
        )
        .font(.system(.caption, design: .rounded, weight: .medium))
        .foregroundStyle(.white.opacity(0.7))
        .multilineTextAlignment(.center)
        .fixedSize(horizontal: false, vertical: true)
    }

    private var footerLinks: some View {
        HStack(spacing: 14) {
            Button(String(localized: "Restore", comment: "Pass sheet: restore purchases")) {
                Task { await pass.restore() }
            }
            .accessibilityIdentifier("pass.restore")
            Text(verbatim: "·").foregroundStyle(.white.opacity(0.4))
            Button(String(localized: "Redeem code", comment: "Pass sheet: open Apple offer code redemption")) {
                showOfferCode = true
            }
            .accessibilityIdentifier("pass.redeem")
            Text(verbatim: "·").foregroundStyle(.white.opacity(0.4))
            Button(String(localized: "Terms", comment: "Pass sheet: terms of use")) {
                openURL(model.config.endpoint("/terms"))
            }
            Text(verbatim: "·").foregroundStyle(.white.opacity(0.4))
            Button(String(localized: "Privacy", comment: "Pass sheet: privacy policy")) {
                openURL(model.config.endpoint("/privacy"))
            }
        }
        .font(.system(.footnote, design: .rounded, weight: .bold))
        .foregroundStyle(Palette.sky)
        .buttonStyle(.plain)
    }
}

/// Plain non-commercial card shown to under-13 kittens (or minors whose significant-change approval
/// is pending) when they tap a gated action. Zero prices, zero buy buttons, zero external links.
struct KittenPassCard: View {
    let onClose: () -> Void

    var body: some View {
        ZStack {
            Color.black.opacity(0.6).ignoresSafeArea().onTapGesture(perform: onClose)
            VStack(spacing: 14) {
                Text("Ask a grown-up", comment: "Kitten gated card: title")
                    .font(.system(.title3, design: .rounded, weight: .black))
                    .foregroundStyle(.white)
                Text(
                    "Ask a grown-up to start this game. You can still join any table someone invites you to and play Sniff every day.",
                    comment: "Kitten gated card: body"
                )
                .font(.system(.callout, design: .rounded, weight: .semibold))
                .foregroundStyle(.white.opacity(0.9))
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                Button {
                    Haptics.shared.tick()
                    onClose()
                } label: {
                    Text("OK", comment: "Kitten gated card: dismiss")
                        .font(.system(.headline, design: .rounded, weight: .black))
                        .foregroundStyle(Palette.ink)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 12)
                        .background(Capsule().fill(Palette.orange).overlay(Capsule().strokeBorder(Palette.ink, lineWidth: 3)))
                }
                .buttonStyle(.plain)
            }
            .padding(22)
            .frame(maxWidth: 340)
            .background(
                RoundedRectangle(cornerRadius: 24, style: .continuous)
                    .fill(Palette.night)
                    .overlay(RoundedRectangle(cornerRadius: 24, style: .continuous).strokeBorder(Palette.ink, lineWidth: 4))
            )
            .padding(20)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("card-kitten-pass")
    }
}
