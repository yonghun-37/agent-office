import type { Bounds, Position } from './types.js';

/** Slide an aisle towards two parallel branches and share the overlapping rail.
 * Only degree-two elbows can be removed. Junctions and private dock approaches stay attached. */
export function shortenAisles(
  rails: Set<number>,
  open: Uint8Array,
  steps: number[],
  positions: Position[],
  fixed: Set<number>,
  areas: Bounds[],
) {
  const inScope = (node: number) => {
    const [x, , z] = positions[node];
    return areas.some(([w, n, e, s]) => w <= x && x <= e && n <= z && z <= s);
  };
  const edge = (node: number, axis: number, sign: number) =>
    (sign > 0 ? node : node - steps[axis]) * 2 + axis;
  const degree = (node: number) =>
    [0, 1].reduce(
      (sum, axis) => sum + Number(rails.has(edge(node, axis, -1))) + Number(rails.has(edge(node, axis, 1))),
      0,
    );
  let changed = true;
  while (changed) {
    changed = false;
    for (const startRail of [...rails]) {
      const axis = startRail % 2,
        side = 1 - axis,
        step = steps[axis],
        a = Math.floor(startRail / 2);
      if (!rails.has(startRail) || !inScope(a) || degree(a) < 2) continue;
      let b = a + step;
      while (!fixed.has(b) && degree(b) === 2 && rails.has(edge(b, axis, 1))) b += step;
      if (!inScope(b)) continue;
      const moveA = !fixed.has(a) && degree(a) === 2;
      const moveB = !fixed.has(b) && degree(b) === 2;
      if (!moveA && !moveB) continue;
      for (const sign of [-1, 1]) {
        const offset = sign * steps[side],
          nextA = a + offset,
          nextB = b + offset;
        if (!rails.has(edge(a, side, sign)) || !rails.has(edge(b, side, sign))) continue;
        if (!inScope(nextA) || !inScope(nextB)) continue;
        let clear = true;
        for (let n = a; n < b; n += step) {
          if (!open[edge(n + offset, axis, 1)] || !inScope(n) || !inScope(n + offset)) {
            clear = false;
            break;
          }
        }
        if (!clear) continue;
        // A perpendicular track in the strip would become a new four-way
        // intersection. Keep this move on a clear aisle.
        for (let n = nextA + step; n < nextB; n += step) {
          if (rails.has(edge(n, side, 1)) && rails.has(edge(n, side, -1))) {
            clear = false;
            break;
          }
        }
        if (!clear || degree(nextA) >= 3 || degree(nextB) >= 3) continue;
        for (let n = a; n < b; n += step) {
          rails.delete(edge(n, axis, 1));
          rails.add(edge(n + offset, axis, 1));
        }
        if (moveA) rails.delete(edge(a, side, sign));
        if (moveB) rails.delete(edge(b, side, sign));
        changed = true;
        break;
      }
    }
  }
}
