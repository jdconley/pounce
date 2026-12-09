import Foundation

/// StoreKit 2 product identifiers for Pounce Pass (`docs/superpowers/specs/2026-12-07-pounce-pass-design.md` §4.1).
public enum PassProductID: String, CaseIterable, Codable, Sendable {
    case monthly = "com.conleychaos.play.pass.monthly"
    case yearly = "com.conleychaos.play.pass.yearly"
    case lifetime = "com.conleychaos.play.pass.lifetime"

    public static let allIdentifiers: [String] = allCases.map(\.rawValue)
}

public enum PassPlan: String, Codable, Equatable, Sendable {
    case monthly
    case yearly
    case lifetime
}

public enum PassStatus: String, Codable, Equatable, Sendable {
    case grandfathered
    case active
    case grace
    case trial
    case notStarted = "not_started"
    case expired
}

/// Server-resolved Pounce Pass state returned by `GET /v1/pass` and `POST /v1/pass/sync`.
public struct PassView: Codable, Equatable, Sendable {
    public var enabled: Bool
    public var status: PassStatus
    public var plan: PassPlan?
    public var grandfathered: Bool
    public var familyShared: Bool
    public var trialStartedAt: Double?
    public var trialEndsAt: Double?
    public var expiresAt: Double?
    public var autoRenew: Bool?

    public init(
        enabled: Bool = false,
        status: PassStatus = .active,
        plan: PassPlan? = nil,
        grandfathered: Bool = false,
        familyShared: Bool = false,
        trialStartedAt: Double? = nil,
        trialEndsAt: Double? = nil,
        expiresAt: Double? = nil,
        autoRenew: Bool? = nil
    ) {
        self.enabled = enabled
        self.status = status
        self.plan = plan
        self.grandfathered = grandfathered
        self.familyShared = familyShared
        self.trialStartedAt = trialStartedAt
        self.trialEndsAt = trialEndsAt
        self.expiresAt = expiresAt
        self.autoRenew = autoRenew
    }

    /// True when the feature is live and this player's 14-day trial ended without a pass.
    public var isExpired: Bool {
        enabled && status == .expired
    }

    /// True when this player has a paid or grandfathered pass (no need to buy).
    public var hasPass: Bool {
        status == .grandfathered || status == .active || status == .grace
    }

    /// Whole days left in an active 14-day trial (1...14), or nil when not in trial.
    public func trialDaysRemaining(now: Date = .now) -> Int? {
        guard enabled, status == .trial, let endsMs = trialEndsAt else { return nil }
        let remaining = (endsMs / 1000) - now.timeIntervalSince1970
        guard remaining > 0 else { return 0 }
        return max(1, Int(ceil(remaining / 86_400)))
    }

    /// Quiet Home trial bar shows only in the last 3 days of the trial (Days 12–14), once per day.
    public func showsHomeTrialNotice(now: Date = .now, dismissedDay: String?, todayKey: String) -> Bool {
        guard enabled, status == .trial, dismissedDay != todayKey else { return false }
        guard let days = trialDaysRemaining(now: now) else { return false }
        return days >= 1 && days <= 3
    }

    /// Only Sniff stays free forever; Nine Lives, Cat Nap, and Box Fort lock when expired.
    public func isDailyGameLocked(_ gameId: String) -> Bool {
        isExpired && gameId != "sniff"
    }

    /// Short plain status line for Settings (`GearSheet`).
    public func statusSummary(now: Date = .now) -> String {
        switch status {
        case .grandfathered:
            return "Early player · Lifetime"
        case .active:
            let name: String = switch plan {
            case .lifetime: "Lifetime"
            case .yearly: "Yearly"
            case .monthly: "Monthly"
            case nil: "Active"
            }
            return familyShared ? "\(name) · Family Sharing" : name
        case .grace:
            return "Check billing"
        case .trial:
            if let days = trialDaysRemaining(now: now), days > 0 {
                return "Free trial · \(days) \(days == 1 ? "day" : "days") left"
            }
            return "Free trial"
        case .notStarted:
            return "14-day free trial"
        case .expired:
            return "Trial ended"
        }
    }
}

public struct PassSyncBody: Encodable, Sendable {
    public var appTransaction: String?
    public var transactions: [String]?

    public init(appTransaction: String? = nil, transactions: [String]? = nil) {
        self.appTransaction = appTransaction
        self.transactions = transactions
    }
}

public protocol PassService: Sendable {
    func fetchPass() async throws -> PassView
    func syncPass(appTransaction: String?, transactions: [String]?) async throws -> PassView
}

extension APIClient: PassService {
    public func fetchPass() async throws -> PassView {
        let data = try await authenticated("GET", "/v1/pass", body: nil)
        return try decode(PassView.self, from: data, status: 200)
    }

    public func syncPass(appTransaction: String?, transactions: [String]?) async throws -> PassView {
        let body = PassSyncBody(appTransaction: appTransaction, transactions: transactions)
        let data = try await authenticated("POST", "/v1/pass/sync", body: body)
        return try decode(PassView.self, from: data, status: 200)
    }
}
