import type { Bounds, Position } from '../types.js';
import type { Manifest } from '../legacy-types.js';
type OfficeNavigation = Manifest['office']['navigation'];
export type Block = OfficeNavigation['obstacles'][number];
export const contains = (outer: Bounds, inner: Bounds) =>
  inner[0] >= outer[0] - 0.00001 &&
  inner[1] >= outer[1] - 0.00001 &&
  inner[2] <= outer[2] + 0.00001 &&
  inner[3] <= outer[3] + 0.00001;
export const overlaps = (a: Bounds, b: Bounds) =>
  a[0] < b[2] - 0.00001 && b[0] < a[2] - 0.00001 && a[1] < b[3] - 0.00001 && b[1] < a[3] - 0.00001;
export const inside = (b: Bounds, p: Position) =>
  p[0] >= b[0] && p[0] <= b[2] && p[2] >= b[1] && p[2] <= b[3];

export function relocatePoint(p: Position, from: Position, to: Position, delta: number): Position {
  const x = p[0] - from[0],
    z = p[2] - from[2],
    c = Math.cos(delta),
    s = Math.sin(delta);
  return [to[0] + c * x + s * z, p[1], to[2] - s * x + c * z];
}
export function relocateBounds(b: Bounds, from: Position, to: Position, delta: number): Bounds {
  if (!delta)
    return [
      b[0] + (to[0] - from[0]),
      b[1] + (to[2] - from[2]),
      b[2] + (to[0] - from[0]),
      b[3] + (to[2] - from[2]),
    ];
  const corners = [
    [b[0], 0, b[1]],
    [b[0], 0, b[3]],
    [b[2], 0, b[1]],
    [b[2], 0, b[3]],
  ].map((point) => relocatePoint(point as Position, from, to, delta));
  return [
    Math.min(...corners.map((p) => p[0])),
    Math.min(...corners.map((p) => p[2])),
    Math.max(...corners.map((p) => p[0])),
    Math.max(...corners.map((p) => p[2])),
  ];
}

// Slab intersection for a walking segment against the padded fixture, including oblique approaches.
function crosses(a: Position, b: Position, box: Bounds, pad: number) {
  let enter = 0,
    leave = 1;
  for (const [axis, start, end] of [
    [0, box[0] - pad, box[2] + pad],
    [2, box[1] - pad, box[3] + pad],
  ]) {
    const delta = b[axis] - a[axis];
    if (Math.abs(delta) < 1e-8) {
      if (a[axis] <= start || a[axis] >= end) return false;
    } else {
      const t1 = (start - a[axis]) / delta,
        t2 = (end - a[axis]) / delta;
      enter = Math.max(enter, Math.min(t1, t2));
      leave = Math.min(leave, Math.max(t1, t2));
      if (enter > leave) return false;
    }
  }
  return true;
}

type Destination = { id: string; bounds: Bounds; spot: string; yaw: number };
const distance = (p: Position, q: Position) => Math.hypot(q[0] - p[0], q[2] - p[2]);

export function patchNavigation(
  nav: OfficeNavigation,
  original: OfficeNavigation,
  office: Bounds,
  fab: Bounds,
  changed: Set<string>,
  required: Set<string>,
  seated: Map<string, Set<string>>,
  destinations: Destination[],
) {
  const { nodes, obstacles } = nav;
  const divider = office[2];
  const sameZone = (a: Position, b: Position) => a[0] < divider === b[0] < divider;
  const onFloor = (p: Position) => inside(p[0] < divider ? office : fab, p);
  const changedBlocks = obstacles.filter((o) => changed.has(o.id));
  function clear(a: Position, b: Position, blocks: Block[], endA?: string, endB?: string) {
    return !blocks.some((o) =>
      crosses(
        a,
        b,
        o.bounds,
        seated.get(endA ?? '')?.has(o.id) || seated.get(endB ?? '')?.has(o.id) ? 0.345 : 0.655,
      ),
    );
  }
  for (const [id, p] of Object.entries(nodes)) {
    const moved = !original.nodes[id] || distance(original.nodes[id], p) > 0.000001;
    if (!onFloor(p) || !clear(p, p, moved ? obstacles : changedBlocks, id)) {
      if (required.has(id)) throw Error('작업 또는 통행 지점이 막힙니다 · ' + id);
      delete nodes[id];
      delete nav.facing[id];
    }
  }
  nav.edges = nav.edges.filter(([a, b]) => {
    if (!nodes[a] || !nodes[b]) return false;
    const moved =
      distance(original.nodes[a] ?? nodes[a], nodes[a]) + distance(original.nodes[b] ?? nodes[b], nodes[b]) >
      0.000001;
    return clear(nodes[a], nodes[b], moved ? obstacles : changedBlocks, a, b);
  });
  const parents = new Map<string, string>();
  function root(id: string): string {
    let leader = id;
    while (parents.has(leader)) leader = parents.get(leader)!;
    if (leader !== id) parents.set(id, leader);
    return leader;
  }
  function join(a: string, b: string) {
    const ar = root(a),
      br = root(b);
    if (ar !== br) parents.set(ar, br);
  }
  for (const [a, b] of nav.edges) join(a, b);

  // Each loose furnishing gets an approach on an exposed side. Prefer its front,
  // then the sides; a wall-mounted piece can be reached from its open face.
  for (const item of destinations) {
    if (nodes[item.spot]) continue;
    const [l, t, r, b] = item.bounds,
      x = (l + r) / 2,
      z = (t + b) / 2,
      gap = 0.76;
    const positions: Position[] = [
      [x, 0, b + gap],
      [r + gap, 0, z],
      [x, 0, t - gap],
      [l - gap, 0, z],
    ];
    const angle = (item.yaw * Math.PI) / 180;
    positions.sort((a, bp) => (bp[0] - a[0]) * Math.sin(angle) + (bp[2] - a[2]) * Math.cos(angle));
    const pick = positions.find(
      (p) => onFloor(p) && x < divider === p[0] < divider && clear(p, p, obstacles),
    );
    if (!pick) throw Error('가구 옆에 작업 공간이 필요합니다 · ' + item.id);
    nodes[item.spot] = pick;
    nav.facing[item.spot] = Math.atan2(x - pick[0], z - pick[2]);
  }
  const main = 'airlock-entry';
  if (!nodes[main]) throw Error('에어락 입구가 필요합니다.');
  // Extend from the reachable component. An elbow gives partition doorways an
  // orthogonal approach while line-of-sight joins keep edited spurs compact.
  let serial = 0;
  function connect(id: string, target: string, bend?: Position) {
    if (bend) {
      let mid: string;
      do {
        mid = 'edit-bend-' + serial++;
      } while (nodes[mid]);
      nodes[mid] = bend;
      nav.edges.push([id, mid], [mid, target]);
      join(id, mid);
      join(mid, target);
    } else {
      nav.edges.push([id, target]);
      join(id, target);
    }
  }
  // A room behind multiple partitions can need more than one turn. Build the
  // visibility detour only when the authored aisles and single elbows fall short.
  function detour(id: string, reached: string[]) {
    const start = nodes[id];
    const targets = reached.filter((n) => sameZone(nodes[n], start));
    if (!targets.length) return false;
    const corners: Position[] = [];
    for (const {
      bounds: [l, t, r, b],
    } of obstacles) {
      for (const x of [l - 0.68, r + 0.68])
        for (const z of [t - 0.68, b + 0.68]) {
          const p: Position = [x, 0, z];
          if (sameZone(start, p) && onFloor(p) && clear(p, p, obstacles)) corners.push(p);
        }
    }
    // A seated destination is between the desk and its chair back. Its
    // short lateral exit has the narrower clearance allowed at that seat.
    const owner = seated.get(id);
    if (owner) {
      const yaw = nav.facing[id] ?? 0;
      for (const o of obstacles.filter((b) => owner.has(b.id))) {
        const [l, t, r, b] = o.bounds;
        const reach = Math.hypot(r - l, b - t) / 2 + 0.85;
        for (const sign of [-1, 1]) {
          const p: Position = [
            start[0] + Math.cos(yaw) * reach * sign,
            0,
            start[2] - Math.sin(yaw) * reach * sign,
          ];
          if (onFloor(p) && sameZone(start, p) && clear(p, p, obstacles)) corners.push(p);
        }
      }
    }
    const points = [start, ...corners],
      previous = new Map<number, number>([[0, -1]]),
      queue = [0];
    for (let index = 0; index < queue.length; index++) {
      const current = queue[index],
        p = points[current],
        startId = current === 0 ? id : undefined;
      const target = targets.find((n) => clear(p, nodes[n], obstacles, startId, n));
      if (target) {
        let last = target;
        for (let i = current; i !== 0; i = previous.get(i)!) {
          let turn: string;
          do {
            turn = 'edit-bend-' + serial++;
          } while (nodes[turn]);
          nodes[turn] = points[i];
          connect(turn, last);
          last = turn;
        }
        connect(id, last);
        return true;
      }
      for (let i = 1; i < points.length; i++)
        if (!previous.has(i) && clear(p, points[i], obstacles, startId)) {
          previous.set(i, current);
          queue.push(i);
        }
    }
    return false;
  }
  const unlinked = new Set(Object.keys(nodes).filter((id) => root(id) !== root(main)));
  while (unlinked.size) {
    const reached = Object.keys(nodes).filter((id) => root(id) === root(main));
    let progress = false;
    for (const id of unlinked) {
      if (root(id) === root(main)) {
        unlinked.delete(id);
        continue;
      }
      const goal = nodes[id];
      const candidates = reached
        .filter((n) => sameZone(nodes[n], goal))
        .sort((a, b) => distance(nodes[a], goal) - distance(nodes[b], goal));
      for (const target of candidates) {
        const from = nodes[target];
        if (clear(goal, from, obstacles, id, target)) {
          connect(id, target);
          progress = true;
          break;
        }
        const elbow = (
          [
            [from[0], 0, goal[2]],
            [goal[0], 0, from[2]],
          ] as Position[]
        ).find((p) => clear(goal, p, obstacles, id) && clear(p, from, obstacles, undefined, target));
        if (elbow) {
          connect(id, target, elbow);
          progress = true;
          break;
        }
      }
      if (root(id) === root(main)) unlinked.delete(id);
    }
    if (!progress && unlinked.size) {
      const id = unlinked.values().next().value!;
      if (!detour(id, reached)) throw Error('에어락까지 보행 경로를 연결할 수 없습니다 · ' + id);
      unlinked.delete(id);
    }
  }
  for (const id of required)
    if (!nodes[id] || root(id) !== root(main)) throw Error('필수 경로가 끊깁니다 · ' + id);
}
