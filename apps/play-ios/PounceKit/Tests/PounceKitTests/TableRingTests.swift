import CoreGraphics
import Testing
@testable import PounceKit

/// The lobby rug is the table the game deals: seats in play order around it, clockwise on screen,
/// with this phone's seat at the bottom (the next seat on its left, as every table draws it).
@Suite struct TableRingTests {
    /// The screen side an angle points to, for readable expectations.
    private func side(_ degrees: Double) -> String {
        let p = TableRing.point(degrees, center: .zero, rx: 1, ry: 1)
        if abs(p.x) < 0.01 { return p.y > 0 ? "bottom" : "top" }
        if abs(p.y) < 0.01 { return p.x < 0 ? "left" : "right" }
        return (p.y > 0 ? "bottom" : "top") + (p.x < 0 ? "-left" : "-right")
    }

    @Test func fourSeatsFromSeatZero() {
        #expect((0..<4).map { side(TableRing.angle($0, of: 4)) } == ["bottom", "left", "top", "right"])
    }

    @Test func fourSeatsFromSeatTwoPutTheNextSeatOnTheLeft() {
        // Seat 2 at the bottom: seat 3 (next) left, seat 0 (partner in Birdwatch) top, seat 1 right.
        #expect((0..<4).map { side(TableRing.angle($0, of: 4, bottom: 2)) } == ["top", "right", "bottom", "left"])
    }

    @Test func twoThreeFiveAndSixSeats() {
        #expect((0..<2).map { side(TableRing.angle($0, of: 2)) } == ["bottom", "top"])
        #expect((0..<3).map { side(TableRing.angle($0, of: 3)) } == ["bottom", "top-left", "top-right"])
        #expect((0..<5).map { side(TableRing.angle($0, of: 5)) } == ["bottom", "bottom-left", "top-left", "top-right", "bottom-right"])
        #expect((0..<6).map { side(TableRing.angle($0, of: 6)) } == ["bottom", "bottom-left", "top-left", "top", "top-right", "bottom-right"])
    }

    @Test func theAddSpotSitsBetweenTheLastSeatAndTheFirst() {
        #expect(side(TableRing.addAngle(of: 1)) == "top")
        #expect(side(TableRing.addAngle(of: 2)) == "right")
        #expect(side(TableRing.addAngle(of: 4)) == "bottom-right")
        // From seat 1's view the join spot turns with the ring: between seat 3 (top) and seat 0 (right).
        #expect(side(TableRing.addAngle(of: 4, bottom: 1)) == "top-right")
    }

    @Test func theLobbyRingsSeatsInPlayAndOffersTheFirstClosedSeat() {
        let me = SeatView(kind: .human, person: Person(id: "a", name: "A", cat: 1), yours: true, presence: .awake)
        let them = SeatView(kind: .human, person: Person(id: "b", name: "B", cat: 2), presence: .awake)
        let seats = [them, SeatView(kind: .closed), me, SeatView(kind: .bot), SeatView(kind: .open), SeatView(kind: .closed)]
        let (ring, add) = TableRing.lobby(seats)
        #expect(ring == [0, 2, 3, 4])
        #expect(add == 1)
        #expect(TableRing.bottom(of: ring, in: seats) == 1)
        #expect(TableRing.bottom(of: [0, 3], in: seats) == 0)
    }
}
