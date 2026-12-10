import { contains, itemBounds, showerFootprint } from './geometry.js'
import type { Bounds, Office, Position } from './types.js'

export function wallPieces(w: Office['world']['walls'][string]): Bounds[] {
  const [x, z] = w.from,
    [ex, ez] = w.to,
    length = Math.hypot(ex - x, ez - z)
  const dx = (ex - x) / length,
    dz = (ez - z) / length,
    half = (w.thickness ?? 0.12) / 2
  const pieces: Bounds[] = []
  const add = (start: number, end: number) => {
    if (start >= end) return
    pieces.push([
      Math.min(x + dx * start, x + dx * end) - half,
      Math.min(z + dz * start, z + dz * end) - half,
      Math.max(x + dx * start, x + dx * end) + half,
      Math.max(z + dz * start, z + dz * end) + half,
    ])
  }
  let at = 0
  for (const o of w.openings.slice().sort((a, b) => a.at - b.at)) {
    add(at, o.at - o.width / 2)
    at = Math.max(at, o.at + o.width / 2)
  }
  add(at, length)
  return pieces
}

/** Access geometry is derived from the edited floors so the renderer and router use the same openings. */
export function siteAccess(office: Office) {
  const roots = Object.entries(office.world.rooms).filter(([, room]) => !room.parent)
  const officeFloors = roots.filter(([, room]) => room.kind !== 'cleanroom')
  const fabFloors = roots.filter(([, room]) => room.kind === 'cleanroom')
  const items = Object.values(office.world.items)
  const barriers: Bounds[] = []
  for (const [, { bounds: a }] of officeFloors) {
    for (const [, { bounds: b }] of fabFloors) {
      for (const axis of [0, 1] as const) {
        const along = axis === 0 ? 1 : 0
        const boundary =
          a[axis] < b[axis] && a[axis + 2] >= b[axis] - 0.02
            ? b[axis]
            : a[axis + 2] > b[axis + 2] && a[axis] <= b[axis + 2] + 0.02
              ? b[axis + 2]
              : undefined
        if (boundary === undefined) continue
        let start = Math.max(a[along], b[along])
        const end = Math.min(a[along + 2], b[along + 2])
        const segment = (to: number) => {
          if (to <= start) return
          barriers.push(
            axis === 0
              ? [boundary - 0.13, start, boundary + 0.13, to]
              : [start, boundary - 0.13, to, boundary + 0.13],
          )
        }
        const locks = items
          .filter((i) => i.capabilities.includes('gown') && Math.abs(i.pose[axis * 2] - boundary) < 1)
          .map((i) => {
            const yaw = i.pose[3] * Math.PI / 180
            const vx = Math.abs(axis === 0 ? Math.sin(yaw) : Math.cos(yaw))
            const vz = Math.abs(axis === 0 ? Math.cos(yaw) : Math.sin(yaw))
            // Intersect the shared edge through the chamber with its local X/Z rectangle.
            const half = 0.03 + Math.min(
              showerFootprint[2] * (i.scale?.[0] ?? 1) / vx,
              showerFootprint[3] * (i.scale?.[2] ?? 1) / vz,
            )
            return [i.pose[along * 2] - half, i.pose[along * 2] + half]
          })
          .sort(([left], [right]) => left - right)
        for (const [left, right] of locks) {
          segment(Math.min(end, left))
          start = Math.max(start, right)
        }
        segment(end)
      }
    }
  }
  const obstacles = [
    ...items.filter((i) => i.footprint).map(itemBounds),
    // The facade generator reserves this entrance before placing its panes.
    ...Object.values(office.world.walls).filter(w => !w.auto).flatMap(wallPieces),
  ]
  let entrance:
    | { x: number; z: number; room: string; yaw: number; inside: Position; outside: Position }
    | undefined
  // Prefer the front edge. With adjoining buildings the first front edge can be internal.
  const directions = [
    [0, 1],
    [0, -1],
    [-1, 0],
    [1, 0],
  ] as const
  for (const [dx, dz] of directions) {
    for (const [room, floor] of officeFloors) {
      const [l, n, r, s] = floor.bounds
      const middle = dz ? (r + l) / 2 : (s + n) / 2
      const span = dz ? r - l : s - n
      for (let shift = 0; shift < Math.max(0.5, span / 2 - 0.9); shift += 0.5) {
        for (const along of shift ? [middle + shift, middle - shift] : [middle]) {
          const x = dx ? (dx > 0 ? r : l) : along
          const z = dz ? (dz > 0 ? s : n) : along
          const outside: Position = [x + dx * 1.05, 0, z + dz * 1.05]
          const inside: Position = [x - dx * 1.05, 0, z - dz * 1.05]
          if (roots.some(([, r]) => contains(r.bounds, outside[0], outside[2]))) continue
          if (obstacles.some(([l, n, r, s]) => x + 1.1 >= l && x - 1.1 <= r && z + 1.1 >= n && z - 1.1 <= s))
            continue
          entrance = { room, x, z, inside, outside, yaw: Math.atan2(dx, dz) }
          return { entrance, barriers }
        }
      }
    }
  }
  return { entrance, barriers }
}
