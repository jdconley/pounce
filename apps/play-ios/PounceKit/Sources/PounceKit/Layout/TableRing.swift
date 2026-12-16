import CoreGraphics
import Foundation

/// Where the lobby's cushions sit, so the rug is the table the game will deal: the seats in play
/// (every seat but the closed ones, which the deal drops) evenly around the rug in seat order,
/// which is play order. Play passes to the next seat, and every table draws the next player on
/// your left, so the ring runs clockwise on screen: you at the bottom, the next seat on your left,
/// and on around. Arranging the cats here arranges the game (and Birdwatch's teams, who sit
/// across).
///
/// Angles are in degrees on a y-down screen: 90 is the bottom, 180 the left, 270 the top.
public enum TableRing {
    /// The seat at `k` of `n` seats in play, with seat `bottom` (also an index among those `n`)
    /// at the bottom.
    public static func angle(_ k: Int, of n: Int, bottom: Int = 0) -> Double {
        guard n > 0 else { return 90 }
        let step = ((k - bottom) % n + n) % n
        return 90 + Double(step) * 360 / Double(n)
    }

    /// The spot for the next player to join: after the last seat and before the first, halfway
    /// between them (the top with one seat in play).
    public static func addAngle(of n: Int, bottom: Int = 0) -> Double {
        guard n > 0 else { return 90 }
        return angle(n - 1, of: n, bottom: bottom) + 180 / Double(n)
    }

    /// A point on the ellipse around `center` at `degrees`.
    public static func point(_ degrees: Double, center: CGPoint, rx: CGFloat, ry: CGFloat) -> CGPoint {
        let a = degrees * .pi / 180
        return CGPoint(x: center.x + CGFloat(cos(a)) * rx, y: center.y + CGFloat(sin(a)) * ry)
    }

    /// The seats a lobby rug puts on the ring (in seat order), and the one closed seat it offers
    /// as the place to add the next player, if any.
    public static func lobby(_ seats: [SeatView]) -> (ring: [Int], add: Int?) {
        let ring = seats.indices.filter { seats[$0].kind != .closed }
        return (ring, seats.indices.first { seats[$0].kind == .closed })
    }

    /// The ring index this device sees at the bottom: its first seat, else the first seat.
    public static func bottom(of ring: [Int], in seats: [SeatView]) -> Int {
        ring.firstIndex { seats[$0].yours } ?? 0
    }
}
