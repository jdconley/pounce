import XCTest

/// Cat Tower's length: the host picks 3 levels or all 10 over Start, and a short game's tower and
/// scoreboard stop at 3. No server: the demo room takes the choice as the server does.
@MainActor
final class ShortGameTests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
    }

    private func launch(_ demo: String, _ more: [String] = []) -> XCUIApplication {
        let app = Live.demo(demo)
        app.launchArguments += ["-settings.soundOn", "<false/>"] + more
        app.launch()
        return app
    }

    func testTheHostPicksALength() {
        let app = launch("lobbyFirst")
        let (three, ten) = (el(app, "lobby.length.3"), el(app, "lobby.length.10"))
        XCTAssertTrue(three.waitForExistence(timeout: Live.t(10)), "no length to pick")
        XCTAssertTrue(ten.isSelected && !three.isSelected, "a table starts at ten levels")
        three.tap()
        XCTAssertTrue(until(5) { three.isSelected && !ten.isSelected }, "3 levels didn't take")
        // It sits between the tray and Start, clear of both, and nothing is off the screen.
        let start = el(app, "lobby.start")
        XCTAssertTrue(start.isHittable && three.isHittable && ten.isHittable)
        XCTAssertLessThanOrEqual(three.frame.maxY, start.frame.minY)
        XCTAssertGreaterThanOrEqual(three.frame.minY, el(app, "lobby.bot").frame.maxY)
        XCTAssertTrue(app.frame.contains(start.frame))
        XCTAssertTrue(app.frame.contains(el(app, "lobby.seat.0").frame))
    }

    func testAGuestSeesTheLengthButCantChangeIt() {
        let app = launch("lobbyGuest", ["-demo-short"])
        let (three, ten) = (el(app, "lobby.length.3"), el(app, "lobby.length.10"))
        XCTAssertTrue(three.waitForExistence(timeout: Live.t(10)), "no length shown")
        XCTAssertTrue(three.isSelected)
        ten.tap()
        XCTAssertFalse(until(1) { ten.isSelected }, "a guest changed the host's choice")
    }

    func testAnotherGameHasNoLength() {
        let app = launch("bird-lobby")
        XCTAssertTrue(el(app, "lobby.start").waitForExistence(timeout: Live.t(10)), "no lobby")
        XCTAssertFalse(el(app, "lobby.length.3").exists)
    }

    func testAShortGamesScoreboardStopsAtThree() {
        let app = launch("table", ["-demo-short"])
        let tower = el(app, "table.tower")
        XCTAssertTrue(tower.waitForExistence(timeout: Live.t(10)), "no table")
        let notNow = el(app, "priming.notNow")
        if notNow.waitForExistence(timeout: 2) {
            dismissPriming(app)
            XCTAssertTrue(notNow.waitForNonExistence(timeout: 3))
        }
        openTower(app)
        tap(app, tower.frame)
        XCTAssertTrue(el(app, "phases").waitForExistence(timeout: Live.t(5)), "no scoreboard")
        for n in 1...3 { XCTAssertTrue(el(app, "phase.\(n)").exists, "level \(n) missing") }
        XCTAssertFalse(el(app, "phase.4").exists, "a short game has no level 4")
    }
}
