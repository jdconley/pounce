import CoreGraphics

/// Pure geometry for Birdwatch's table (design §5.2), in SpriteKit scene points (origin
/// bottom-left, y up), for the real view size.
///
/// A phone or iPad, top to bottom: the top band (the paw menu at its left), the window (every
/// other seat's cat on an arc around it, the sill in its middle with the trump badge and the bid
/// chip on its top corners), the score strip, and the hand: one row of cards, or two when one
/// row would hide their numerals. The phase panels (bid, put back, trump) sit on the sill, which
/// is empty while they are up.
///
/// `.handOnly` is a phone at a table a TV shows: the top band with a status line under it, the
/// sill's room for the panels, and the hand, bigger. No cats, no strip.
///
/// On a phone or iPad the last trick waits in the window's open middle (`lastArea`), over the sill
/// and clear of the cats, until this phone plays again: a row of smaller cards in play order, each
/// under the face of the cat that played it.
///
/// `.tv` is the TV across the room (1920 by 1080 points): every seat on the arc (seat 0 at the
/// bottom, then in play order to its left), the sill in the middle, the score strip along the
/// bottom with the turn banner over it. No hand, no controls.
public struct BirdLayout: Equatable, Sendable {
    public enum Mode: Equatable, Sendable { case table, handOnly, tv }

    /// A card is this much taller than it is wide.
    public static let cardAspect: CGFloat = 1.42
    public static let buttonHit: CGFloat = 44
    /// The least of a card's width that shows when cards overlap in the hand: its numeral and toy.
    public static let minPeek: CGFloat = 0.4
    /// A cat's name tag (and its bid sign) hang this much of the cat's side below it.
    public static let nameDrop: CGFloat = 0.32

    public let size: CGSize
    public let mode: Mode
    public let roomy: Bool
    public let topBand: CGRect
    public let menuButton: CGPoint
    public let statusLine: CGRect
    /// The cats, in the order asked for (`barSeats`, or every seat on a TV).
    public let seatSpots: [CGPoint]
    public let catSide: CGFloat
    public let window: CGRect
    public let sill: CGRect
    public let sillCard: CGSize
    public let trumpBadge: CGPoint
    public let bidChip: CGPoint
    public let strip: CGRect
    public let hand: CGRect
    public let cardSize: CGSize
    /// TV only: the turn banner's middle.
    public let banner: CGPoint
    /// The longest a cat's name tag may be, before `tagRoom` cuts it.
    public let maxTag: CGFloat
    /// The last trick's plate, in the window's open middle (`.table` only; zero elsewhere, and
    /// where no room is left: the trick goes straight to its winner there).
    public let lastArea: CGRect
    /// A card in the last trick, and the step from one card's middle to the next.
    public let lastCard: CGSize
    public let lastStep: CGFloat
    /// The face over each last-trick card: the cat that played it.
    public var lastFace: CGFloat { (lastCard.width * 0.5).rounded() }
    /// The plate's padding around the cards and faces.
    public static let lastPad: CGFloat = 6

    /// `others` is how many cats sit around the window (every seat on a TV). `handCount` sizes the
    /// hand's band (one row or two).
    public init(size: CGSize, safeTop: CGFloat, safeBottom: CGFloat, others: Int, handCount: Int, mode: Mode = .table) {
        self.size = size
        self.mode = mode
        let w = size.width
        let h = size.height
        roomy = mode == .tv || min(w, h) >= 640
        let top = h - safeTop
        let bottom = safeBottom

        if mode == .tv {
            topBand = .zero
            menuButton = CGPoint(x: w - 90, y: h - 70)
            statusLine = .zero
            catSide = 150
            cardSize = .zero
            hand = .zero
            strip = CGRect(x: 160, y: bottom + 40, width: w - 320, height: 92)
            banner = CGPoint(x: w / 2, y: strip.maxY + 46)
            window = CGRect(x: 60, y: strip.maxY + 90, width: w - 120, height: top - strip.maxY - 120)
            seatSpots = Self.arc(count: others, in: window, cat: catSide, full: true)
            // Clear of the cats at the top and bottom of the arc (with their tags), and the sides.
            let clearY = catSide * (1.05 + Self.nameDrop) + 16
            var tvSill = window.insetBy(dx: catSide * 1.35 + 60, dy: clearY)
            // Narrower where a cat on the arc's shoulders would touch it.
            for spot in seatSpots where abs(spot.y - tvSill.midY) < tvSill.height / 2 + catSide * 0.9 {
                let half = abs(spot.x - tvSill.midX) - catSide * 0.6 - 16
                if half < tvSill.width / 2 { tvSill = tvSill.insetBy(dx: tvSill.width / 2 - max(half, 200), dy: 0) }
            }
            sill = tvSill
            let sc = min(150, sill.height * 0.8 / Self.cardAspect)
            sillCard = CGSize(width: sc, height: sc * Self.cardAspect)
        } else {
            let band: CGFloat = roomy ? 70 : 52
            topBand = CGRect(x: 0, y: top - band, width: w, height: band)
            menuButton = CGPoint(x: (roomy ? 44 : 30), y: topBand.midY)
            banner = .zero
            let maxCard: CGFloat = mode == .handOnly ? (roomy ? 120 : 84) : (roomy ? 96 : 66)
            let cw = min(maxCard, max(50, w * (mode == .handOnly ? 0.2 : 0.165)))
            cardSize = CGSize(width: cw, height: (cw * Self.cardAspect).rounded())
            let rows = Self.rows(count: handCount, width: w - 16, card: cw)
            let handHeight = cardSize.height + (rows == 2 ? cardSize.height * 0.5 : 0) + 22
            hand = CGRect(x: 8, y: bottom + 6, width: w - 16, height: handHeight)
            if mode == .handOnly {
                statusLine = CGRect(x: 16, y: topBand.minY - 34, width: w - 32, height: 30)
                strip = .zero
                catSide = 0
                seatSpots = []
                window = CGRect(x: 0, y: hand.maxY + 8, width: w, height: statusLine.minY - hand.maxY - 16)
                sill = window.insetBy(dx: 16, dy: 8)
                sillCard = CGSize(width: cw * 0.8, height: cw * 0.8 * Self.cardAspect)
            } else {
                statusLine = .zero
                let stripHeight: CGFloat = roomy ? 52 : 40
                strip = CGRect(x: 12, y: hand.maxY + 8, width: w - 24, height: stripHeight)
                window = CGRect(x: 0, y: strip.maxY + 6, width: w, height: max(topBand.minY - strip.maxY - 6, 120))
                catSide = min(roomy ? 140 : 70, max(48, min(w * 0.17, window.height * 0.24)))
                seatSpots = Self.arc(count: others, in: window, cat: catSide, full: false)
                // The sill is a wide band along the window's bottom, under every cat and its tag.
                var sillTop = window.minY + 10 + (roomy ? 460 : 320)
                for spot in seatSpots { sillTop = min(sillTop, spot.y - catSide * (0.5 + Self.nameDrop) - 4) }
                let sw = min(window.width - 28, roomy ? 760 : 420)
                sill = CGRect(x: window.midX - sw / 2, y: window.minY + 10, width: sw, height: max(sillTop - window.minY - 10, 110))
                let sc = min(cw * 0.95, sill.height * 0.44 / Self.cardAspect, sill.width * 0.2)
                sillCard = CGSize(width: sc, height: sc * Self.cardAspect)
            }
        }
        if mode == .tv {
            // Just over the sill's top corners: across a room every card stays in full view.
            trumpBadge = CGPoint(x: sill.maxX - 60, y: sill.maxY + 66)
            bidChip = CGPoint(x: sill.minX + 90, y: sill.maxY + 40)
        } else {
            trumpBadge = CGPoint(x: sill.maxX - (roomy ? 34 : 22), y: sill.maxY - (roomy ? 34 : 22))
            bidChip = CGPoint(x: sill.minX + (roomy ? 48 : 34), y: sill.maxY - (roomy ? 34 : 22))
        }
        maxTag = mode == .tv ? 360 : max(catSide * 1.9, 120)
        let last = mode == .table
            ? Self.lastPlate(window: window, sill: sill, cats: seatSpots, catSide: catSide, width: w, count: others + 1,
                             maxCard: sillCard.width * 0.85)
            : nil
        lastArea = last?.plate ?? .zero
        lastCard = last.map { CGSize(width: $0.card, height: ($0.card * Self.cardAspect).rounded()) } ?? .zero
        lastStep = last?.step ?? 0
    }

    /// The last trick's plate: the biggest row of `count` cards (each with its cat's face over it)
    /// that fits in the window over the sill, clear of every cat and of a short name tag under it.
    /// Longer names are cut to stay clear of it (`tagRoom`). Nil when the cards would be too small
    /// to read.
    static func lastPlate(
        window: CGRect, sill: CGRect, cats: [CGPoint], catSide c: CGFloat, width: CGFloat, count: Int, maxCard: CGFloat
    ) -> (plate: CGRect, card: CGFloat, step: CGFloat)? {
        guard count > 1, sill.width > 0 else { return nil }
        let pad = lastPad
        // A card, its face over it and the winner's lift: this many card widths tall.
        let tall = cardAspect * 1.08 + 0.5 * 0.85
        var boxes: [CGRect] = []
        for s in cats {
            // The cat with its count, dealer chip and partner heart; then a short name's tag.
            boxes.append(CGRect(x: s.x - c * 0.7, y: s.y - c * 0.5, width: c * 1.4, height: c * 1.05))
            let tag = min(c * 1.5, width - 16)
            let left = max(8, min(s.x - tag / 2, width - 8 - tag))
            boxes.append(CGRect(x: left, y: s.y - c * (0.5 + nameDrop) - c * 0.13 - 4, width: tag, height: c * (nameDrop + 0.13) + 4))
        }
        let bottom = sill.maxY + 8
        let top = window.maxY - 10
        let floors = [bottom] + boxes.map { $0.maxY + 6 }.filter { $0 > bottom && $0 < top }.sorted()
        let ceilings = [top] + boxes.map { $0.minY - 6 }.filter { $0 > bottom && $0 < top }
        let mid = window.midX
        var best: (plate: CGRect, card: CGFloat, step: CGFloat)?
        // Overlapped cards hide their point coins: they count as a tenth smaller.
        var bestScore: CGFloat = 0
        for f in floors {
            for t in ceilings where t - f > 40 {
                var half = window.width / 2 - 10
                for b in boxes where b.minY < t && b.maxY > f {
                    if b.minX <= mid, b.maxX >= mid { half = 0; break }
                    half = min(half, b.minX > mid ? b.minX - mid - 6 : mid - b.maxX - 6)
                }
                let roomW = 2 * half - 2 * pad
                let roomH = t - f - 2 * pad
                guard roomW > 0, roomH > 0 else { continue }
                // Side by side where they fit; else overlapped, each numeral and toy still showing.
                let n = CGFloat(count - 1)
                let apart = min(roomW / (1 + 1.06 * n), roomH / tall, maxCard)
                let over = min(roomW / (1 + 0.62 * n), roomH / tall, maxCard)
                let (card, ratio) = apart >= over * 0.9 ? (apart, 1.06) : (over, 0.62)
                let cw = card.rounded(.down)
                let score = ratio > 1 ? cw : cw * 0.9
                guard cw >= 24, score > bestScore + 0.5 else { continue }
                bestScore = score
                let pw = cw * (1 + ratio * n) + 2 * pad
                let ph = cw * tall + 2 * pad
                let plate = CGRect(x: mid - pw / 2, y: (f + t) / 2 - ph / 2, width: pw, height: ph)
                best = (plate.integral, cw, (cw * ratio).rounded())
            }
        }
        return best
    }

    /// The last trick's cards' middles, left to right in play order (the winner's is lifted by the
    /// scene).
    public func lastSlots(count: Int) -> [CGPoint] {
        guard count > 0, lastArea.width > 0 else { return [] }
        let y = lastArea.minY + Self.lastPad + lastCard.height / 2
        let x0 = lastArea.minX + Self.lastPad + lastCard.width / 2
        return (0..<count).map { CGPoint(x: x0 + lastStep * CGFloat($0), y: y) }
    }

    /// The winner's card sits this much higher than the rest.
    public var lastLift: CGFloat { (lastCard.height * 0.08).rounded() }

    /// A last-trick face's middle, over the card at `slot` (`lifted`: the winner's).
    public func lastFaceSpot(_ slot: CGPoint, lifted: Bool) -> CGPoint {
        CGPoint(x: slot.x, y: slot.y + (lifted ? lastLift : 0) + lastCard.height / 2 + lastFace * 0.35)
    }

    /// Cats on the window's arc. A table puts them from the left edge over the top to the right
    /// (play goes left from the bottom seat); a TV puts every seat around, seat 0 at the bottom.
    static func arc(count: Int, in window: CGRect, cat: CGFloat, full: Bool) -> [CGPoint] {
        guard count > 0 else { return [] }
        let cx = window.midX
        let rx = window.width / 2 - cat * 0.62 - 6
        if full {
            let cy = window.midY
            let ry = window.height / 2 - cat * 0.55
            return (0..<count).map { i in
                let a = (270 - Double(i) * 360 / Double(count)) * .pi / 180
                return CGPoint(x: cx + CGFloat(cos(a)) * rx, y: cy + CGFloat(sin(a)) * ry)
            }
        }
        // The cats ride the window's top half, from its middle up and over; the sill is below them.
        let cy = window.minY + window.height * 0.52
        let ry = window.maxY - cat * 0.62 - cy
        if count == 1 { return [CGPoint(x: cx, y: cy + ry)] }
        return (0..<count).map { i in
            let a = (180 - Double(i) * 180 / Double(count - 1)) * .pi / 180
            return CGPoint(x: cx + CGFloat(cos(a)) * rx, y: cy + CGFloat(sin(a)) * ry)
        }
    }

    /// One row unless it would show less than `minPeek` of each card.
    static func rows(count: Int, width: CGFloat, card: CGFloat) -> Int {
        guard count > 1 else { return 1 }
        let step = (width - card) / CGFloat(count - 1)
        return step >= card * minPeek ? 1 : 2
    }

    public func handRows(count: Int) -> Int { Self.rows(count: count, width: hand.width, card: cardSize.width) }

    /// Each card's middle in the hand, left to right (two rows: the first half behind, higher).
    public func handSlots(count: Int) -> [CGPoint] {
        guard count > 0, cardSize.width > 0 else { return [] }
        let cw = cardSize.width
        let rows = Self.rows(count: count, width: hand.width, card: cw)
        func row(_ n: Int, y: CGFloat) -> [CGPoint] {
            guard n > 0 else { return [] }
            let step = n > 1 ? min((hand.width - cw) / CGFloat(n - 1), cw * 0.92) : 0
            let span = cw + step * CGFloat(n - 1)
            let x0 = hand.midX - span / 2 + cw / 2
            return (0..<n).map { CGPoint(x: x0 + step * CGFloat($0), y: y) }
        }
        let low = hand.minY + cardSize.height / 2 + 4
        if rows == 1 { return row(count, y: low) }
        let back = (count + 1) / 2
        return row(back, y: low + cardSize.height * 0.5) + row(count - back, y: low)
    }

    /// The visible strip of each card in a row of `count` (its full width when it doesn't overlap).
    public func peek(count: Int) -> CGFloat {
        let rows = Self.rows(count: count, width: hand.width, card: cardSize.width)
        let n = rows == 1 ? count : (count + 1) / 2
        guard n > 1 else { return cardSize.width }
        return min((hand.width - cardSize.width) / CGFloat(n - 1), cardSize.width * 0.92)
    }

    /// Where a card played by the cat at `spot` lands on the sill: toward its cat. `nil` is the
    /// bottom seat (this phone's hand).
    /// The room a seat's name tag has on each side of its cat's middle, in points: to the screen's
    /// edge (8 in), and to the sill (12 clear) where a tag `tagHeight` tall hangs level with it,
    /// as the side seats do on a TV. A tag wider than both sides together is cut to fit; one wider
    /// than its nearer side slides toward the other.
    public func tagRoom(at index: Int, tagHeight: CGFloat) -> (left: CGFloat, right: CGFloat) {
        guard seatSpots.indices.contains(index) else { return (0, 0) }
        let spot = seatSpots[index]
        var room = (left: spot.x - 8, right: size.width - spot.x - 8)
        let middle = spot.y - catSide * 0.5 - tagHeight * 0.35
        let level = middle + tagHeight / 2 > sill.minY && middle - tagHeight / 2 < sill.maxY
        // Clear of the last trick's plate, level with it, the same way.
        if lastArea.width > 0, middle + tagHeight / 2 > lastArea.minY, middle - tagHeight / 2 < lastArea.maxY {
            if spot.x < lastArea.minX { room.right = min(room.right, lastArea.minX - 8 - spot.x) }
            if spot.x > lastArea.maxX { room.left = min(room.left, spot.x - lastArea.maxX - 8) }
        }
        guard level, sill.width > 0 else { return (max(room.left, 0), max(room.right, 0)) }
        if spot.x < sill.minX { room.right = min(room.right, sill.minX - 12 - spot.x) }
        if spot.x > sill.maxX { room.left = min(room.left, spot.x - sill.maxX - 12) }
        return (max(room.left, 0), max(room.right, 0))
    }

    /// The room a seat's bid sign (up at its cat's right, `signHeight` tall) has on each side of
    /// the cat's middle: to the screen's edge, and clear of the last trick's plate where it is
    /// level with it. A sign with no room at the right goes to the left.
    public func signRoom(at index: Int, signHeight: CGFloat) -> (left: CGFloat, right: CGFloat) {
        guard seatSpots.indices.contains(index) else { return (0, 0) }
        let spot = seatSpots[index]
        var room = (left: spot.x - 8, right: size.width - spot.x - 8)
        let middle = spot.y + catSide * 0.36
        if lastArea.width > 0, middle + signHeight / 2 > lastArea.minY, middle - signHeight / 2 < lastArea.maxY {
            if spot.x < lastArea.minX { room.right = min(room.right, lastArea.minX - 6 - spot.x) }
            if spot.x > lastArea.maxX { room.left = min(room.left, spot.x - lastArea.maxX - 6) }
        }
        return (max(room.left, 0), max(room.right, 0))
    }

    public func sillSpot(toward spot: CGPoint?) -> CGPoint {
        // On a phone or iPad the bid chip and the trump badge ride the sill's top edge: the trick
        // keeps under them.
        let chips: CGFloat = mode == .table ? (roomy ? 52 : 38) : 0
        let area = CGRect(x: sill.minX, y: sill.minY, width: sill.width, height: max(sill.height - chips, sillCard.height * 1.2))
        let c = CGPoint(x: area.midX, y: area.midY)
        let dx = area.width / 2 - sillCard.width * 0.62
        let dy = max(area.height / 2 - sillCard.height * 0.56, 0)
        guard let spot else { return CGPoint(x: c.x, y: c.y - dy) }
        let angle = atan2(spot.y - c.y, spot.x - c.x)
        var x = c.x + cos(angle) * dx
        // A low sill (a TV's) has no room above and below: the cards from the top and the bottom
        // seat sit side by side instead of on top of each other.
        if dy < sillCard.height * 0.3, abs(cos(angle)) < 0.4 { x += (sin(angle) > 0 ? 1 : -1) * sillCard.width * 0.6 }
        return CGPoint(x: x, y: c.y + sin(angle) * dy)
    }
}
