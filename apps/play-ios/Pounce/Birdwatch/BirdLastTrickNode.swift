import PounceKit
import SpriteKit
import SwiftUI

/// The last trick, up in the window (`BirdLayout.lastArea`) until this phone plays again: a violet
/// plate with the trick's cards in play order, each under the face of the cat that played it, the
/// winner's card lifted and glowing. One `FadeGroup`, so it fades as one layer.
@MainActor
final class BirdLastTrickNode: FadeGroup {
    private let plate = SKSpriteNode(texture: BirdArt.sill())
    private var cards: [SKSpriteNode] = []
    private var rings: [SKSpriteNode] = []
    private var faces: [SKSpriteNode] = []
    private let glow = SKSpriteNode(texture: BirdArt.cardGlow())
    /// The trick drawn, and the layout it was drawn for.
    private(set) var trick: BirdLastTrick?
    private var drawnFor: BirdLayout?
    private var drawnCats: [Int] = []

    override init(rasterize: Bool = false) {
        super.init(rasterize: rasterize)
        plate.centerRect = BirdArt.sliceCenter
        plate.alpha = 0.92
        addChild(plate)
        glow.centerRect = BirdArt.sliceCenter
        glow.blendMode = .add
        addChild(glow)
    }

    /// Where each card sits, in scene points (the winner's lifted), in `trick.cards` order.
    func cardSpots(_ trick: BirdLastTrick, layout: BirdLayout) -> [CGPoint] {
        layout.lastSlots(count: trick.cards.count).enumerated().map { i, slot in
            trick.cards[i].seat == trick.winner ? CGPoint(x: slot.x, y: slot.y + layout.lastLift) : slot
        }
    }

    /// Draws `trick` on `layout`'s plate. `cat` is each seat's cat (`SeatInfo.catIndex`).
    func show(_ trick: BirdLastTrick, layout: BirdLayout, cat: (Seat) -> Int) {
        let cats = trick.cards.map { cat($0.seat) }
        guard trick != self.trick || layout != drawnFor || cats != drawnCats else { return }
        self.trick = trick
        drawnFor = layout
        drawnCats = cats
        let plateRect = layout.lastArea
        plate.size = plateRect.size
        plate.position = CGPoint(x: plateRect.midX, y: plateRect.midY)
        plate.zPosition = 0
        while cards.count < trick.cards.count {
            let card = SKSpriteNode()
            let ring = SKSpriteNode(texture: TableArt.table(ArtName.ring))
            ring.colorBlendFactor = 0.85
            let face = SKSpriteNode()
            addChild(card)
            addChild(ring)
            addChild(face)
            cards.append(card)
            rings.append(ring)
            faces.append(face)
        }
        let spots = cardSpots(trick, layout: layout)
        let side = layout.lastFace
        for i in cards.indices {
            let shown = i < trick.cards.count
            cards[i].isHidden = !shown
            rings[i].isHidden = !shown
            faces[i].isHidden = !shown
            guard shown else { continue }
            let played = trick.cards[i]
            let won = played.seat == trick.winner
            let card = cards[i]
            card.texture = BirdCardFactory.shared.face(played.card)
            card.size = layout.lastCard
            card.position = spots[i]
            // Left to right: each card covers the one before it, never its numeral.
            card.zPosition = 2 + CGFloat(i) * 2
            let at = layout.lastFaceSpot(layout.lastSlots(count: trick.cards.count)[i], lifted: won)
            rings[i].color = UIColor(SeatInfo.ringColor(played.seat))
            rings[i].size = CGSize(width: side, height: side)
            rings[i].position = at
            rings[i].zPosition = 40 + CGFloat(i) * 2
            faces[i].texture = TableArt.cat(cats[i], .idle)
            faces[i].size = CGSize(width: side * 0.92, height: side * 0.92)
            faces[i].position = at
            faces[i].zPosition = 41 + CGFloat(i) * 2
            if won {
                glow.isHidden = false
                glow.size = CGSize(width: layout.lastCard.width + 10, height: layout.lastCard.height + 10)
                glow.position = spots[i]
                glow.zPosition = card.zPosition - 0.5
            }
        }
        if !trick.cards.contains(where: { $0.seat == trick.winner }) { glow.isHidden = true }
    }

    /// The plate's frame in scene points (zero when nothing is up).
    var plateFrame: CGRect {
        guard trick != nil, !isHidden, let layout = drawnFor else { return .zero }
        return layout.lastArea
    }

    /// Flying to the cat that took it: not drawn over until it lands.
    private(set) var leaving = false

    /// Shrinks the plate into `point` (the winner's cat) and clears it; `from` is the plate's middle.
    func leave(to point: CGPoint, from: CGPoint, done: @escaping @MainActor () -> Void) {
        leaving = true
        let k: CGFloat = 0.2
        removeAllActions()
        run(.sequence([
            .group([
                .scale(to: k, duration: 0.24).eased(.easeIn),
                .move(to: CGPoint(x: point.x - from.x * k, y: point.y - from.y * k), duration: 0.24).eased(.easeIn),
                .sequence([.wait(forDuration: 0.1), .fadeOut(withDuration: 0.14)]),
            ]),
        ])) { [weak self] in
            self?.leaving = false
            self?.clear()
            done()
        }
    }

    func clear() {
        leaving = false
        trick = nil
        drawnFor = nil
        drawnCats = []
        removeAllActions()
        isHidden = true
        alpha = 1
        setScale(1)
        position = .zero
    }
}
