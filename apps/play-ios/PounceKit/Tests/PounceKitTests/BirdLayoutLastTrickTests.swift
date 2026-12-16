import CoreGraphics
import Testing
@testable import PounceKit

/// The last trick's plate (`BirdLayout.lastArea`): in the window's open middle on every phone and
/// iPad, over the sill and clear of every cat and its name tag, with cards big enough to read.
@Suite struct BirdLayoutLastTrickTests {
    static let screens: [(name: String, size: CGSize, top: CGFloat, bottom: CGFloat)] = [
        ("SE", CGSize(width: 375, height: 667), 20, 6),
        ("Pro", CGSize(width: 402, height: 874), 62, 34),
        ("Pro Max", CGSize(width: 440, height: 956), 62, 34),
        ("iPad", CGSize(width: 1032, height: 1376), 24, 20),
        ("iPad wide", CGSize(width: 1376, height: 1032), 24, 20),
        ("iPad mini", CGSize(width: 744, height: 1133), 24, 20),
    ]

    @Test(arguments: [3, 4, 5])
    func plateFitsEveryScreen(others: Int) {
        for screen in Self.screens {
            let l = BirdLayout(size: screen.size, safeTop: screen.top, safeBottom: screen.bottom, others: others, handCount: 13)
            let what = "\(screen.name), \(others + 1) players"
            let plate = l.lastArea
            #expect(plate.width > 0, "\(what): no room")
            #expect(l.window.contains(plate), "\(what): plate \(plate) off the window \(l.window)")
            #expect(plate.minY > l.sill.maxY, "\(what): plate on the sill")
            #expect(l.lastCard.width >= 24, "\(what): cards \(l.lastCard.width) wide")
            #expect(l.lastCard.width <= l.sillCard.width, "\(what): bigger than the trick")
            let slots = l.lastSlots(count: others + 1)
            for slot in slots {
                let card = CGRect(x: slot.x - l.lastCard.width / 2, y: slot.y - l.lastCard.height / 2,
                                  width: l.lastCard.width, height: l.lastCard.height + l.lastLift)
                #expect(plate.contains(card.insetBy(dx: 0.5, dy: 0.5)), "\(what): a card off the plate")
                let face = l.lastFaceSpot(slot, lifted: true)
                #expect(face.y + l.lastFace / 2 <= plate.maxY + 0.5, "\(what): a face off the plate")
            }
            for (i, spot) in l.seatSpots.enumerated() {
                let c = l.catSide
                let cat = CGRect(x: spot.x - c * 0.6, y: spot.y - c * 0.5, width: c * 1.2, height: c * 1.05)
                #expect(!cat.intersects(plate), "\(what): cat \(i) under the plate")
                // Its tag, as wide as the room it gets, level with where it hangs.
                let tagH: CGFloat = 21
                let room = l.tagRoom(at: i, tagHeight: tagH)
                let middle = spot.y - c * 0.5 - tagH * 0.35
                let tag = CGRect(x: spot.x - room.left, y: middle - tagH / 2, width: room.left + room.right, height: tagH)
                #expect(!tag.intersects(plate), "\(what): tag \(i) \(tag) under the plate \(plate)")
            }
        }
    }

    /// A bid sign ("120", as big as the largest text makes it) sits up at its cat's right, or at its
    /// left where the right has no room (`BirdSeatNode.setSign`): never on the plate.
    @Test(arguments: [3, 4, 5])
    func bidSignsKeepOffThePlate(others: Int) {
        for screen in Self.screens {
            let l = BirdLayout(size: screen.size, safeTop: screen.top, safeBottom: screen.bottom, others: others, handCount: 13)
            let c = l.catSide
            let sign = CGSize(width: max(c * 0.62, c * 0.3 * 1.25 * 1.8 + 16), height: c * 0.3 * 1.25 + 10)
            for (i, spot) in l.seatSpots.enumerated() {
                let room = l.signRoom(at: i, signHeight: c * 0.6)
                let x = c * 0.46
                let dx = x + sign.width / 2 <= room.right ? x : -min(x, max(room.left - sign.width / 2, 0))
                let rect = CGRect(x: spot.x + dx - sign.width / 2, y: spot.y + c * 0.36 - sign.height / 2, width: sign.width, height: sign.height)
                #expect(!rect.intersects(l.lastArea), "\(screen.name), \(others + 1) players: seat \(i)'s sign \(rect) on the plate \(l.lastArea)")
            }
        }
    }

    @Test func noPlateOnATVOrAHandOnlyPhone() {
        let tv = BirdLayout(size: CGSize(width: 1920, height: 1080), safeTop: 0, safeBottom: 0, others: 4, handCount: 0, mode: .tv)
        #expect(tv.lastArea == .zero)
        let hand = BirdLayout(size: CGSize(width: 390, height: 844), safeTop: 47, safeBottom: 34, others: 0, handCount: 9, mode: .handOnly)
        #expect(hand.lastArea == .zero)
        #expect(hand.lastSlots(count: 4).isEmpty)
    }

    @Test func slotsRunLeftToRightInPlayOrder() {
        let l = BirdLayout(size: CGSize(width: 402, height: 874), safeTop: 62, safeBottom: 34, others: 3, handCount: 9)
        let slots = l.lastSlots(count: 4)
        #expect(slots.count == 4)
        #expect(zip(slots, slots.dropFirst()).allSatisfy { $0.x < $1.x && abs($0.y - $1.y) < 0.01 })
        #expect(abs((slots.first!.x + slots.last!.x) / 2 - l.lastArea.midX) < 1)
    }
}
