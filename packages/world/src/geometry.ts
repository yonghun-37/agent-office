import { seasonalEntry } from './seasonal-items.js';
import type { Bounds, Item, OfficeDocument, Position, Zone } from './types.js';

export const degrees = (a: number) => (a * 180) / Math.PI;
export function transform(p: Position, pose: Item['pose'], scale: Position = [1, 1, 1]): Position {
  const a = (pose[3] * Math.PI) / 180,
    x = p[0] * scale[0],
    z = p[2] * scale[2];
  return [
    pose[0] + x * Math.cos(a) + z * Math.sin(a),
    pose[1] + p[1] * scale[1],
    pose[2] - x * Math.sin(a) + z * Math.cos(a),
  ];
}
export function local(p: Position, pose: Item['pose'], scale: Position = [1, 1, 1]): Position {
  const q = transform([p[0] - pose[0], p[1] - pose[1], p[2] - pose[2]], [0, 0, 0, -pose[3]]);
  return [q[0] / scale[0], q[1] / scale[1], q[2] / scale[2]];
}
export function envelope(points: Position[]): Bounds {
  const xs = points.map((p) => p[0]),
    zs = points.map((p) => p[2]);
  return [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)];
}
export function corners([l, n, r, s]: Bounds): Position[] {
  return [
    [l, 0, n],
    [l, 0, s],
    [r, 0, n],
    [r, 0, s],
  ];
}
// Physical base of the R5 air-shower assembly in its own X/Z coordinate system.
export const showerFootprint: Bounds = [-2.025, -1.52, 2.025, 1.52];
export function itemBounds(item: Item): Bounds {
  const seasonal = seasonalEntry(item);
  // Saved dolls can still carry the footprint from before the asset was enlarged.
  const footprint = seasonal && seasonal.modelScale !== 1 ? seasonal.footprint : item.footprint;
  return envelope(
    corners(footprint ?? [-0.5, -0.5, 0.5, 0.5]).map((p) => transform(p, item.pose, item.scale)),
  );
}
export type Interval = [number, number];

/** Keep exposed portions of a line segment after clipping overlapping obstructions. */
export function subtractIntervals([start, end]: Interval, covered: readonly Interval[]): Interval[] {
  const remaining: Interval[] = [];
  for (const [a, b] of covered.slice().sort(([l], [r]) => l - r)) {
    if (a >= end) break;
    if (a > start) remaining.push([start, a]);
    start = Math.max(start, b);
    if (start >= end) break;
  }
  if (start < end) remaining.push([start, end]);
  return remaining;
}

export function contains(b: Bounds, x: number, z: number) {
  return x >= b[0] && x <= b[2] && z >= b[1] && z <= b[3];
}
export function zoneOf(office: OfficeDocument, roomId: string): Zone {
  const seen = new Set<string>();
  while (!seen.has(roomId)) {
    seen.add(roomId);
    const room = office.world.rooms[roomId];
    if (room?.kind === 'cleanroom') return 'cleanroom';
    if (!room?.parent) break;
    roomId = room.parent;
  }
  return 'office';
}
export function matches(id: string, item: Item, selector: string) {
  if (selector.startsWith('type:'))
    return (
      item.type === selector.slice(5) ||
      (selector === 'type:bookshelf' &&
        ['catalogShelf', 'libraryShelf', 'binderBookcase'].includes(item.type))
    );
  if (selector.startsWith('tag:')) return item.tags.includes(selector.slice(4));
  if (selector.startsWith('cap:')) return item.capabilities.includes(selector.slice(4));
  return id === selector;
}

// The authored R5 gate is two metres across and the wings swing along local Z.
// Both readers face away from the shower so the approach node is outside the wings.
export function gateApproach(gate: Item): Position {
  return transform([0, 0, 1.05], gate.pose)
}
