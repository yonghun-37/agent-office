import { contains, itemBounds, showerFootprint, transform } from './geometry.js'
import type { Bounds, Item, Office, Position } from './types.js'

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

export function sharedFace(a: Bounds, b: Bounds) {
  for (const axis of [0, 1] as const) {
    const along = axis === 0 ? 1 : 0
    const min = Math.max(a[along], b[along]), max = Math.min(a[along + 2], b[along + 2])
    if (max <= min) continue
    const forward = Math.abs(a[axis + 2] - b[axis]) <= 1e-8
    if (forward || Math.abs(a[axis] - b[axis + 2]) <= 1e-8)
      return { axis, along, min, max, forward, boundary: forward ? a[axis + 2] : a[axis] }
  }
}

export function fabContacts(office: Office) {
  const roots = Object.entries(office.world.rooms).filter(([, room]) => !room.parent)
  return roots.filter(([, r]) => r.kind !== 'cleanroom').flatMap(([room, a]) =>
    roots.filter(([, r]) => r.kind === 'cleanroom').flatMap(([fab, b]) => {
      const face = sharedFace(a.bounds, b.bounds)
      return face ? [{ ...face, room, fab }] : []
    }))
}

export function fabGeometryChanged(before: Office, after: Office) {
  const fabs = (office: Office) => Object.entries(office.world.rooms)
    .filter(([, r]) => !r.parent && r.kind === 'cleanroom')
    .map(([id, r]) => [id, r.bounds])
  return JSON.stringify(fabs(before)) !== JSON.stringify(fabs(after)) ||
    JSON.stringify(fabContacts(before)) !== JSON.stringify(fabContacts(after))
}

type ContactPart = ReturnType<typeof fabContacts>[number]
export type FabContact = ContactPart & { officeRooms: string[] }

/** Merge contiguous office frontage for a single FAB face. */
export function fabContactFaces(office: Office) {
  const faces: FabContact[] = []
  for (const edge of fabContacts(office).sort((a, b) => a.min - b.min)) {
    const face = faces.find(f => f.fab === edge.fab && f.axis === edge.axis && f.forward === edge.forward &&
      f.boundary === edge.boundary && edge.min <= f.max)
    if (face) {
      face.max = Math.max(face.max, edge.max)
      face.officeRooms.push(edge.room)
    } else faces.push({ ...edge, officeRooms: [edge.room] })
  }
  return faces
}

export function showerOnContact(office: Office, shower: Item, face: FabContact) {
  const center = shower.pose[face.along * 2]
  if (Math.abs(shower.pose[face.axis * 2] - face.boundary) > 1e-8 ||
      center <= face.min || center >= face.max) return false
  return (['entry', 'exit'] as const).every(side => {
    const spot = shower.workSpots.find(s => s.use === side)
    if (!spot) return false
    const [x, , z] = transform(spot.offset, shower.pose, shower.scale)
    const offset = (face.axis === 0 ? x : z) - face.boundary
    const direction = face.forward === (side === 'exit') ? 1 : -1
    const rooms = side === 'entry' ? face.officeRooms : [face.fab]
    return offset * direction > 0.01 && rooms.some(id => contains(office.world.rooms[id].bounds, x, z))
  })
}

export function requireFabContact(office: Office) {
  if (Object.values(office.world.rooms).some(r => !r.parent && r.kind === 'cleanroom') && !fabContacts(office).length)
    throw Error('FAB가 사무실과 맞닿는 면이 없습니다. 한 면을 사무실 경계에 맞추세요.')
}

/** Access geometry is derived from the edited floors so the renderer and router use the same openings. */
export function siteAccess(office: Office) {
  const roots = Object.entries(office.world.rooms).filter(([, room]) => !room.parent)
  const officeFloors = roots.filter(([, room]) => room.kind !== 'cleanroom')
  const items = Object.values(office.world.items)
  const barriers: Bounds[] = []
  for (const face of fabContactFaces(office)) {
    const { axis, along, boundary, min, max } = face
    let start = min
    const segment = (to: number) => {
      if (to <= start) return
      barriers.push(axis === 0
        ? [boundary - 0.13, start, boundary + 0.13, to]
        : [start, boundary - 0.13, to, boundary + 0.13])
    }
    const locks = items
      .filter(i => i.capabilities.includes('gown') && showerOnContact(office, i, face))
      .map(i => {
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
      segment(Math.min(max, left))
      start = Math.max(start, right)
    }
    segment(max)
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
