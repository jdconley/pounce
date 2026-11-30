/**
 * A pencilled digit (spec, "Nine Lives: pencil"): drawn by hand, in strokes, never on a paw tile.
 * The strokes are the app's (`Pounce/Daily/NineLives/TV/NineLivesPencil.swift`): the same points
 * in a 100 by 100 box, smoothed the same way.
 */
const STROKES: readonly (readonly (readonly (readonly [number, number])[])[])[] = [
  [[[33, 30], [54, 12]], [[54, 12], [52, 50], [53, 89]]],
  [[[27, 33], [34, 15], [54, 11], [70, 24], [66, 44], [47, 64], [26, 87]], [[26, 87], [50, 85], [77, 87]]],
  [[[28, 20], [45, 11], [66, 17], [67, 37], [45, 47]], [[45, 47], [70, 52], [72, 76], [50, 90], [25, 80]]],
  [[[57, 12], [40, 38], [21, 63]], [[21, 63], [50, 61], [81, 62]], [[60, 37], [60, 62], [58, 90]]],
  [[[71, 13], [50, 13], [34, 14]], [[34, 14], [31, 30], [29, 46]], [[29, 46], [48, 37], [71, 50], [71, 75], [50, 90], [25, 81]]],
  [[[65, 13], [42, 27], [28, 54], [31, 79], [50, 90], [70, 79], [69, 57], [50, 49], [31, 63]]],
  [[[24, 15], [50, 14], [76, 14]], [[76, 14], [58, 46], [44, 89]]],
  [[[66, 25], [50, 11], [32, 22], [38, 41], [61, 54], [71, 74], [51, 90], [30, 76], [37, 56], [61, 42], [66, 25]]],
  [[[69, 31], [53, 12], [33, 21], [32, 41], [49, 50], [66, 40], [69, 24]], [[69, 24], [66, 58], [57, 90]]],
];

const mid = (p: readonly [number, number], q: readonly [number, number]) => `${(p[0] + q[0]) / 2} ${(p[1] + q[1]) / 2}`;

/** A smooth line through `p`: quadratic curves between midpoints, each point a control. */
function line(p: readonly (readonly [number, number])[]): string {
  let d = `M${p[0]![0]} ${p[0]![1]}`;
  if (p.length === 2) return `${d}L${p[1]![0]} ${p[1]![1]}`;
  for (let k = 1; k < p.length - 1; k++) {
    const end = k === p.length - 2 ? `${p[k + 1]![0]} ${p[k + 1]![1]}` : mid(p[k]!, p[k + 1]!);
    d += `Q${p[k]![0]} ${p[k]![1]} ${end}`;
  }
  return d;
}

const PATHS = STROKES.map((strokes) => strokes.map(line).join(""));

/** The nine digits' shapes, once per page. */
export function PencilDefs() {
  return (
    <>
      {PATHS.map((d, k) => (
        <g id={`nl-pencil-${k + 1}`} key={k}>
          <path class="nl-pencil-line" d={d} />
          <path class="nl-pencil-grain" d={d} />
        </g>
      ))}
    </>
  );
}

export function PencilDigit(props: { digit: number }) {
  return (
    <svg class="nl-pencil-digit" viewBox="0 0 100 100" aria-hidden="true">
      <use href={`#nl-pencil-${props.digit}`} />
    </svg>
  );
}
