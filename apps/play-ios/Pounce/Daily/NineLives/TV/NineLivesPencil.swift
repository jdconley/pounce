import PounceKit
import SwiftUI

/// A pencilled digit (spec, "Nine Lives: pencil"): drawn by hand, in strokes, never on a paw tile.
/// The strokes are the web's (`apps/play-web/src/daily/nine-lives/pencil.tsx`): the same points in a
/// 100 by 100 box, smoothed the same way (quadratic curves between midpoints).
struct PencilDigitShape: Shape {
    let digit: Int

    private static let strokes: [[[(CGFloat, CGFloat)]]] = [
        [[(33, 30), (54, 12)], [(54, 12), (52, 50), (53, 89)]],
        [[(27, 33), (34, 15), (54, 11), (70, 24), (66, 44), (47, 64), (26, 87)], [(26, 87), (50, 85), (77, 87)]],
        [[(28, 20), (45, 11), (66, 17), (67, 37), (45, 47)], [(45, 47), (70, 52), (72, 76), (50, 90), (25, 80)]],
        [[(57, 12), (40, 38), (21, 63)], [(21, 63), (50, 61), (81, 62)], [(60, 37), (60, 62), (58, 90)]],
        [[(71, 13), (50, 13), (34, 14)], [(34, 14), (31, 30), (29, 46)], [(29, 46), (48, 37), (71, 50), (71, 75), (50, 90), (25, 81)]],
        [[(65, 13), (42, 27), (28, 54), (31, 79), (50, 90), (70, 79), (69, 57), (50, 49), (31, 63)]],
        [[(24, 15), (50, 14), (76, 14)], [(76, 14), (58, 46), (44, 89)]],
        [[(66, 25), (50, 11), (32, 22), (38, 41), (61, 54), (71, 74), (51, 90), (30, 76), (37, 56), (61, 42), (66, 25)]],
        [[(69, 31), (53, 12), (33, 21), (32, 41), (49, 50), (66, 40), (69, 24)], [(69, 24), (66, 58), (57, 90)]],
    ]

    func path(in r: CGRect) -> Path {
        var p = Path()
        guard (1...9).contains(digit) else { return p }
        func at(_ q: (CGFloat, CGFloat)) -> CGPoint { CGPoint(x: r.minX + r.width * q.0 / 100, y: r.minY + r.height * q.1 / 100) }
        for points in Self.strokes[digit - 1] {
            p.move(to: at(points[0]))
            if points.count == 2 { p.addLine(to: at(points[1])) }
            for k in 1..<max(1, points.count - 1) {
                let (a, b) = (points[k], points[k + 1])
                let end = k == points.count - 2 ? b : ((a.0 + b.0) / 2, (a.1 + b.1) / 2)
                p.addQuadCurve(to: at(end), control: at(a))
            }
        }
        return p
    }
}

/// The digit in graphite: a stroke, and a lighter pass beside it, its grain.
struct PencilDigit: View {
    let digit: Int
    let size: CGFloat

    var body: some View {
        ZStack {
            PencilDigitShape(digit: digit)
                .stroke(NineLivesStyle.pencil, style: StrokeStyle(lineWidth: size * 0.13, lineCap: .round, lineJoin: .round))
            PencilDigitShape(digit: digit)
                .stroke(NineLivesStyle.pencilGrain, style: StrokeStyle(lineWidth: size * 0.04, lineCap: .round, lineJoin: .round))
                .offset(x: size * 0.025, y: -size * 0.025)
        }
        .frame(width: size, height: size)
        .compositingGroup()
    }
}

/// A dark cell with a dashed edge, the pencil's paper: a pencilled cell, or a key while Pencil is on.
struct PencilPaper: View {
    let corner: CGFloat
    let line: CGFloat
    var edge = true

    var body: some View {
        RoundedRectangle(cornerRadius: corner, style: .continuous)
            .fill(NineLivesStyle.pencilPaper)
            .overlay {
                if edge {
                    RoundedRectangle(cornerRadius: corner, style: .continuous)
                        .strokeBorder(NineLivesStyle.pencil, style: StrokeStyle(lineWidth: line, dash: [line * 3, line * 2.2]))
                }
            }
    }
}
