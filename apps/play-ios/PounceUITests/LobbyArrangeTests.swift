import XCTest

/// The host arranges the lobby to match the real table: seats are play order (and Birdwatch's
/// teams), so a cat dragged onto another seat, or "Swap seats" in the seat menu, trades the two.
/// No server: the demo room takes a swap as the server does.
@MainActor
final class LobbyArrangeTests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
    }

    private func lobby() -> XCUIApplication {
        let app = Live.demo("lobbyFamily")
        app.launchArguments += ["-settings.soundOn", "<false/>"]
        app.launch()
        XCTAssertTrue(el(app, "lobby.seat.3").waitForExistence(timeout: Live.t(10)), "no lobby")
        return app
    }

    private func swapped(_ app: XCUIApplication, _ a: Int, _ b: Int, was: (String, String)) -> Bool {
        until(5) { self.el(app, "lobby.seat.\(a)").label == was.1 && self.el(app, "lobby.seat.\(b)").label == was.0 }
    }

    func testTheHostDragsACatOntoAnotherSeatToSwapThem() {
        let app = lobby()
        let (one, three) = (el(app, "lobby.seat.1"), el(app, "lobby.seat.3"))
        let was = (one.label, three.label)
        one.press(forDuration: 0.2, thenDragTo: three)
        XCTAssertTrue(swapped(app, 1, 3, was: was), "the drag didn't swap: \(el(app, "lobby.seat.1").label) / \(el(app, "lobby.seat.3").label)")
    }

    func testTheHostSwapsSeatsFromTheSeatMenu() {
        let app = lobby()
        let (two, four) = (el(app, "lobby.seat.2"), el(app, "lobby.seat.4"))
        let was = (two.label, four.label)
        two.tap()
        let swap = el(app, "seatmenu.swapSeats")
        XCTAssertTrue(swap.waitForExistence(timeout: Live.t(5)), "no Swap seats in the menu of someone else's seat")
        swap.tap()
        XCTAssertTrue(el(app, "lobby.swap").waitForExistence(timeout: Live.t(5)), "no swap banner")
        four.tap()
        XCTAssertTrue(swapped(app, 2, 4, was: was), "the menu swap didn't take")
    }
}
