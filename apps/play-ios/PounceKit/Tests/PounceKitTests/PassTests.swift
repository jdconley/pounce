import Foundation
import Testing

@testable import PounceKit

struct PassTests {
    @Test func ageLimitsOfferPassOnlyToTeensAndAdults() {
        #expect(!AgeLimits(band: nil).offersPass)
        #expect(!AgeLimits(band: .kitten).offersPass)
        #expect(AgeLimits(band: .teen).offersPass)
        #expect(AgeLimits(band: .adult).offersPass)
    }

    @Test func homeTrialNoticeShowsOnlyInLastThreeDaysAndRespectsDismissal() {
        let now = Date(timeIntervalSince1970: 1_765_000_000)
        let dayMs: Double = 86_400_000

        let tenDaysLeft = PassView(enabled: true, status: .trial, trialEndsAt: now.timeIntervalSince1970 * 1000 + 10 * dayMs)
        #expect(!tenDaysLeft.showsHomeTrialNotice(now: now, dismissedDay: nil, todayKey: "2026-12-08"))

        let threeDaysLeft = PassView(enabled: true, status: .trial, trialEndsAt: now.timeIntervalSince1970 * 1000 + 2.5 * dayMs)
        #expect(threeDaysLeft.trialDaysRemaining(now: now) == 3)
        #expect(threeDaysLeft.showsHomeTrialNotice(now: now, dismissedDay: nil, todayKey: "2026-12-08"))
        #expect(!threeDaysLeft.showsHomeTrialNotice(now: now, dismissedDay: "2026-12-08", todayKey: "2026-12-08"))
        #expect(threeDaysLeft.showsHomeTrialNotice(now: now, dismissedDay: "2026-12-07", todayKey: "2026-12-08"))
    }

    @Test func dailyLockKeepsSniffFreeForever() {
        let expired = PassView(enabled: true, status: .expired)
        #expect(!expired.isDailyGameLocked("sniff"))
        #expect(expired.isDailyGameLocked("nine-lives"))
        #expect(expired.isDailyGameLocked("cat-nap"))
        #expect(expired.isDailyGameLocked("box-fort"))

        let active = PassView(enabled: true, status: .active, plan: .yearly, familyShared: true)
        #expect(!active.isDailyGameLocked("nine-lives"))
        #expect(active.statusSummary() == "Yearly · Family Sharing")
    }

    @Test func decodesPassViewFromServerJSON() throws {
        let json = """
        {"enabled":true,"status":"not_started","plan":null,"grandfathered":false,"familyShared":false,"trialStartedAt":null,"trialEndsAt":null,"expiresAt":null,"autoRenew":null}
        """
        let view = try JSONDecoder().decode(PassView.self, from: Data(json.utf8))
        #expect(view.enabled)
        #expect(view.status == .notStarted)
        #expect(!view.isExpired)
    }
}
