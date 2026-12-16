import Foundation
import Observation
import PounceKit
import StoreKit
import UIKit

/// StoreKit 2 + server-verified Pounce Pass state (`docs/superpowers/specs/2026-12-07-pounce-pass-design.md` §7.1).
/// All StoreKit and network calls run asynchronously off the main thread; `@MainActor` holds only
/// small value state for SwiftUI.
@MainActor @Observable
final class PassStore {
    enum PurchaseOutcome: Equatable {
        case purchased
        case pendingApproval
        case cancelled
        case failed(String)
    }

    private(set) var view: PassView = PassView()
    private(set) var products: [Product] = []
    private(set) var isBusy = false
    private(set) var askSent = false
    private(set) var errorMessage: String?
    private(set) var homeTrialNoticeDismissedDay: String?

    /// Presents `PassSheet` (for teens/adults) from `RootView`.
    var sheetPresented = false
    /// Presents the plain non-commercial `KittenPassCard` (for under-13 kittens) from `RootView`.
    var kittenCardPresented = false

    @ObservationIgnored private let service: any PassService
    @ObservationIgnored private let defaults: UserDefaults
    /// False in staged runs (UI tests, demos, screenshots): nothing the app does on its own (the
    /// transaction listener, preloading products, the entitlement sync) asks StoreKit, whose
    /// sandbox can ask a simulator with no Apple Account to sign in, over every screen. Opening
    /// the Pass sheet, buying and restoring still do.
    @ObservationIgnored private let storeKitAtLaunch: Bool
    @ObservationIgnored private var updatesTask: Task<Void, Never>?
    @ObservationIgnored private var pendingRetry: (@MainActor () async -> Void)?

    private static let dismissedDayKey = "pounce.pass.homeNoticeDismissedDay"

    init(service: any PassService, defaults: UserDefaults = .standard, storeKitAtLaunch: Bool = true) {
        self.service = service
        self.defaults = defaults
        self.storeKitAtLaunch = storeKitAtLaunch
        self.homeTrialNoticeDismissedDay = defaults.string(forKey: Self.dismissedDayKey)
    }

    /// Starts the lifetime StoreKit 2 transaction listener and preloads the 3 products in the background.
    func start(allowSync: @escaping @MainActor () -> Bool) {
        guard storeKitAtLaunch, updatesTask == nil else { return }
        updatesTask = Task { [weak self] in
            for await result in Transaction.updates {
                guard let self else { return }
                guard case .verified(let tx) = result else { continue }
                if allowSync() {
                    await self.syncTransactions([result.jwsRepresentation])
                }
                await tx.finish()
            }
        }
        Task { await loadProducts() }
    }

    /// Preloads Monthly, Yearly, and Lifetime products from StoreKit 2.
    func loadProducts() async {
        guard let loaded = try? await Product.products(for: PassProductID.allIdentifiers) else { return }
        let order = PassProductID.allIdentifiers
        products = loaded.sorted {
            (order.firstIndex(of: $0.id) ?? 99) < (order.firstIndex(of: $1.id) ?? 99)
        }
    }

    func product(for id: PassProductID) -> Product? {
        products.first { $0.id == id.rawValue }
    }

    /// Fetches `GET /v1/pass` and, when `allowSync` is true, syncs StoreKit `AppTransaction` and
    /// `Transaction.currentEntitlements` to `POST /v1/pass/sync`.
    func refresh(allowSync: Bool) async {
        if let fetched = try? await service.fetchPass() {
            view = fetched
        }
        guard allowSync, storeKitAtLaunch else { return }
        let (appTx, txJWS) = await Self.collectStoreKitJWS()
        guard appTx != nil || !txJWS.isEmpty || view.familyShared else { return }
        if let synced = try? await service.syncPass(appTransaction: appTx, transactions: txJWS) {
            view = synced
        }
    }

    /// Collects verified `AppTransaction` + `Transaction.currentEntitlements` JWS strings off the main actor.
    private nonisolated static func collectStoreKitJWS() async -> (String?, [String]) {
        var appTx: String?
        if case .verified? = try? await AppTransaction.shared,
           let result = try? await AppTransaction.shared {
            appTx = result.jwsRepresentation
        }
        var txs: [String] = []
        for await result in Transaction.currentEntitlements {
            if case .verified = result {
                txs.append(result.jwsRepresentation)
            }
        }
        return (appTx, txs)
    }

    private func syncTransactions(_ jwsList: [String]) async {
        if let synced = try? await service.syncPass(appTransaction: nil, transactions: jwsList) {
            view = synced
        }
    }

    /// Purchases `product` via StoreKit 2, syncs the verified JWS to the server, finishes the
    /// transaction, and retries any gated action that triggered the sheet.
    func purchase(_ product: Product) async -> PurchaseOutcome {
        guard !isBusy else { return .cancelled }
        isBusy = true
        errorMessage = nil
        askSent = false
        defer { isBusy = false }
        do {
            let result = try await product.purchase()
            switch result {
            case .success(let verification):
                guard case .verified(let tx) = verification else {
                    let msg = String(localized: "Apple couldn't verify that purchase.", comment: "Pass sheet: unverified receipt")
                    errorMessage = msg
                    return .failed(msg)
                }
                await syncTransactions([verification.jwsRepresentation])
                await tx.finish()
                // Optimistically mark active even if server sync was briefly offline.
                if !view.hasPass {
                    let plan: PassPlan = switch product.id {
                    case PassProductID.lifetime.rawValue: .lifetime
                    case PassProductID.yearly.rawValue: .yearly
                    default: .monthly
                    }
                    view = PassView(enabled: true, status: .active, plan: plan, grandfathered: false, familyShared: false)
                }
                let retry = pendingRetry
                pendingRetry = nil
                sheetPresented = false
                if let retry { await retry() }
                return .purchased
            case .pending:
                askSent = true
                return .pendingApproval
            case .userCancelled:
                return .cancelled
            @unknown default:
                return .cancelled
            }
        } catch {
            let msg = String(localized: "Purchase didn't go through. Try again.", comment: "Pass sheet: purchase error")
            errorMessage = msg
            return .failed(msg)
        }
    }

    /// Runs `AppStore.sync()` and posts every current entitlement to `POST /v1/pass/sync`.
    func restore() async {
        guard !isBusy else { return }
        isBusy = true
        errorMessage = nil
        defer { isBusy = false }
        do {
            try await AppStore.sync()
            let (appTx, txs) = await Self.collectStoreKitJWS()
            let synced = try await service.syncPass(appTransaction: appTx, transactions: txs)
            view = synced
            if synced.hasPass {
                let retry = pendingRetry
                pendingRetry = nil
                sheetPresented = false
                if let retry { await retry() }
            } else {
                errorMessage = String(localized: "No active Pounce Pass found on this Apple Account.", comment: "Pass sheet: restore found none")
            }
        } catch {
            errorMessage = String(localized: "Couldn't restore purchases right now.", comment: "Pass sheet: restore error")
        }
    }

    /// Called after Apple's `.offerCodeRedemption` sheet finishes.
    func refreshAfterOfferCode() async {
        await refresh(allowSync: true)
        if view.hasPass {
            let retry = pendingRetry
            pendingRetry = nil
            sheetPresented = false
            if let retry { await retry() }
        }
    }

    /// Opens Apple's native Manage Subscriptions sheet.
    func manageSubscriptions() async {
        guard let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first else { return }
        try? await AppStore.showManageSubscriptions(in: scene)
        await refresh(allowSync: true)
    }

    /// Opens `PassSheet` (for teens/adults) or `KittenPassCard` (for kittens / held minor approval).
    func presentGate(offersPass: Bool, heldForApproval: Bool, funnel: Funnel, retry: (@MainActor () async -> Void)? = nil) {
        errorMessage = nil
        askSent = false
        if offersPass && !heldForApproval {
            pendingRetry = retry
            sheetPresented = true
            funnel.reach(.passSheetShown)
            if products.isEmpty { Task { await loadProducts() } }
        } else {
            pendingRetry = nil
            kittenCardPresented = true
        }
    }

    func dismissSheet() {
        sheetPresented = false
        pendingRetry = nil
        errorMessage = nil
        askSent = false
    }

    // MARK: quiet Home late-trial notice (Days 12–14)

    private static func todayKey() -> String {
        let cal = Calendar.current
        let c = cal.dateComponents([.year, .month, .day], from: .now)
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    }

    func showsHomeTrialNotice(offersPass: Bool, heldForApproval: Bool) -> Bool {
        guard offersPass && !heldForApproval else { return false }
        return view.showsHomeTrialNotice(now: .now, dismissedDay: homeTrialNoticeDismissedDay, todayKey: Self.todayKey())
    }

    func dismissHomeTrialNotice() {
        let today = Self.todayKey()
        homeTrialNoticeDismissedDay = today
        defaults.set(today, forKey: Self.dismissedDayKey)
    }
}
