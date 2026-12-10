import { siteAccess } from './access.js'
import { contains, gateApproach, itemBounds, showerFootprint, transform, zoneOf } from './geometry.js'
import type { Bounds, Office, Point } from './types.js'

type Wall = Office['world']['walls'][string]
const paneWidth = 2.8
const pitch = 4.5
const cornerGap = 0.6
const wallGap = 0.45
const maxSlots = 4096
const sides = [
  { name: 'north', along: 0, across: 1, high: false },
  { name: 'east', along: 1, across: 0, high: true },
  { name: 'south', along: 0, across: 1, high: true },
  { name: 'west', along: 1, across: 0, high: false },
] as const
const precision = (n: number) => Math.round(n * 1e5) / 1e5
const overlap = (a: Bounds, b: Bounds) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1]
const around = ([x, z]: Point, gap: number): Bounds => [x - gap, z - gap, x + gap, z + gap]
const lineBounds = (from: Point, to: Point, gap: number): Bounds => [
  Math.min(from[0], to[0]) - gap, Math.min(from[1], to[1]) - gap,
  Math.max(from[0], to[0]) + gap, Math.max(from[1], to[1]) + gap,
]

// Clip the actual segment. A diagonal partition's bounding box can cover much
// more than the partition itself.
function intersects(wall: Wall, bounds: Bounds) {
  let start = 0
  let end = 1
  for (const axis of [0, 1] as const) {
    const origin = wall.from[axis]
    const delta = wall.to[axis] - origin
    if (!delta) {
      if (origin < bounds[axis] || origin > bounds[axis + 2]) return false
    } else {
      const a = (bounds[axis] - origin) / delta
      const b = (bounds[axis + 2] - origin) / delta
      start = Math.max(start, Math.min(a, b))
      end = Math.min(end, Math.max(a, b))
    }
  }
  return start <= end
}

function wallBlocksPane(wall: Wall, from: Point, to: Point) {
  const box = lineBounds(from, to, wallGap + (wall.thickness ?? 0.12) / 2)
  if (!intersects(wall, box)) return false
  const along = from[0] === to[0] ? 1 : 0
  const across = along === 1 ? 0 : 1
  if (wall.kind !== 'low' || wall.from[across] !== wall.to[across]) return true
  // An exterior R5 low wall is a sill. Preserve the authored wall, and
  // reserve the full width of each opening, including on reversed segments.
  const direction = Math.sign(wall.to[along] - wall.from[along])
  return wall.openings.some(opening => {
    const centre = wall.from[along] + direction * opening.at
    return centre - opening.width / 2 <= box[along + 2] && centre + opening.width / 2 >= box[along]
  })
}

function reservedAreas(office: Office) {
  const blocked: Bounds[] = []
  for (const item of Object.values(office.world.items)) {
    if (item.capabilities.includes('gown')) {
      blocked.push(itemBounds({ ...item, footprint: showerFootprint }))
    } else if (item.footprint || item.type.toLowerCase().includes('partition') || item.gateFor) {
      blocked.push(itemBounds(item))
    }
    for (const spot of item.workSpots) {
      const [x, , z] = transform(spot.offset, item.pose, item.scale)
      blocked.push(around([x, z], 0.25))
    }
    if (item.gateFor) {
      const [x, , z] = gateApproach(item)
      blocked.push(around([x, z], 0.4))
    }
  }
  const { entrance } = siteAccess(office)
  if (entrance) blocked.push(around([entrance.x, entrance.z], 1.65))
  return blocked
}

function windowSlots(office: Office) {
  const { rooms, walls } = office.world
  const floors = Object.entries(rooms).filter(([, room]) => {
    const parent = room.parent && rooms[room.parent]
    if (!parent) return true
    const [l, n, r, s] = room.bounds
    return !contains(parent.bounds, l, n) || !contains(parent.bounds, r, s)
  }).map(([id, room]) => ({ id, ...room, zone: zoneOf(office, id) }))
  // A shared, coincident exterior belongs to one floor. Prefer the building
  // over its subrooms, then use the room ID for a stable tie break.
  floors.sort((a, b) => Number(!!a.parent) - Number(!!b.parent) || (a.id < b.id ? -1 : 1))
  // Check dimensions before entrance discovery, which searches a facade for a
  // clear gate. Reject geometry whose precision or allocation is unworkable.
  const sizeError = '외벽 창문을 배치하기에는 바닥 범위가 너무 큽니다.'
  for (const { bounds, zone } of floors) {
    if (zone === 'cleanroom') continue
    if (bounds.some(n => !Number.isSafeInteger(Math.round(n * 1e5))) ||
        bounds[2] - bounds[0] > pitch * maxSlots || bounds[3] - bounds[1] > pitch * maxSlots)
      throw Error(sizeError)
  }
  const manualWalls = Object.values(walls).filter(wall => !wall.auto)
  const blocked = reservedAreas(office)
  const slots = new Map<string, Wall>()
  let budget = maxSlots
  for (const [index, floor] of floors.entries()) {
    if (floor.zone === 'cleanroom') continue
    for (const { name, along, across, high } of sides) {
      const edgeIndex = across + (high ? 2 : 0)
      const edge = floor.bounds[edgeIndex]
      const outward = edge + (high ? 0.01 : -0.01)
      const adjoining = floors.filter((other, i) => {
        if (index === i) return false
        if (other.bounds[across] <= outward && other.bounds[across + 2] >= outward) return true
        return other.bounds[edgeIndex] === edge && (i < index || other.zone === 'cleanroom')
      })
      let start = floor.bounds[along]
      const end = floor.bounds[along + 2]
      const covered = adjoining.map(({ bounds }) => [bounds[along], bounds[along + 2]])
        .sort(([a], [b]) => a - b)
      covered.push([end, end])
      for (const [left, right] of covered) {
        const stop = Math.min(left, end)
        const min = start + cornerGap
        const max = stop - cornerGap - paneWidth
        start = Math.max(start, right)
        if (max < min) continue
        // World-space pitch keeps a slot's identity when either end grows. A
        // short exposed return can fit a pane entirely between two grid lines.
        let first = Math.ceil((min - cornerGap) / pitch)
        let last = Math.floor((max - cornerGap) / pitch)
        let fallback: number | undefined
        if (last < first) {
          fallback = (min + max) / 2
          first = last = Math.round((fallback - cornerGap) / pitch)
        }
        if (last - first + 1 > budget) throw Error(sizeError)
        budget -= last - first + 1
        for (let slot = first; slot <= last; slot++) {
          const a = precision(fallback ?? (cornerGap + slot * pitch))
          const b = precision(a + paneWidth)
          const from: Point = along === 0 ? [a, edge] : [edge, a]
          const to: Point = along === 0 ? [b, edge] : [edge, b]
          const box = lineBounds(from, to, 0.2)
          if (blocked.some(area => overlap(area, box)) || manualWalls.some(wall => wallBlocksPane(wall, from, to)))
            continue
          const id = 'window-' + floor.id + '-' + name + '-' + slot
          slots.set(id, { kind: 'window', room: floor.id, from, to, openings: [], auto: true })
        }
      }
    }
  }
  return slots
}

function samePose(a: Wall, b: Wall) {
  return a.room === b.room && a.from[0] === b.from[0] && a.from[1] === b.from[1] &&
    a.to[0] === b.to[0] && a.to[1] === b.to[1]
}

export function repairOfficeWindows(office: Office, previous?: Office) {
  const added: string[] = []
  const updated: string[] = []
  const removed: string[] = []
  const walls = { ...office.world.walls }
  const omitted = new Set(office.world.omittedWindowSlots ?? previous?.world.omittedWindowSlots)
  let slots = windowSlots(office)

  if (previous) {
    // A floor edit can move a slot or remove it. Compare a directly saved
    // pane to both its old position and its expected position on the new floor.
    for (const [id, old] of Object.entries(previous.world.walls)) {
      if (!old.auto) continue
      const incoming = walls[id]
      const expected = slots.get(id)
      if (!incoming) {
        if (expected) omitted.add(id)
        continue
      }
      if (incoming.auto && (samePose(incoming, old) || (expected && samePose(incoming, expected)))) continue
      omitted.add(id)
      if (incoming.auto) {
        walls[id] = { ...incoming }
        delete walls[id].auto
        updated.push(id)
      }
    }
    if (updated.length) slots = windowSlots({ ...office, world: { ...office.world, walls } })
  }
  for (const [id, wall] of Object.entries(walls)) {
    if (wall.auto && (!slots.has(id) || omitted.has(id))) {
      delete walls[id]
      removed.push(id)
    }
  }
  for (const [id, expected] of slots) {
    if (omitted.has(id)) continue
    const current = walls[id]
    if (current && (!current.auto || samePose(expected, current))) continue
    walls[id] = expected
    if (current) updated.push(id)
    else added.push(id)
  }
  const omissionsChanged = omitted.size !== (office.world.omittedWindowSlots?.length ?? 0)
  if (added.length || updated.length || removed.length || omissionsChanged) {
    const world = { ...office.world, walls }
    if (omitted.size) world.omittedWindowSlots = [...omitted]
    office = { ...office, world }
  }
  return { office, added, updated, removed }
}

function editWindow(office: Office, id: string, delta?: Point) {
  const original = office.world.walls[id]
  if (original?.kind !== 'window') throw Error('창문을 선택하세요.')
  const walls = { ...office.world.walls }
  if (delta) {
    if (!delta.every(Number.isFinite)) throw Error('올바른 좌표를 입력하세요.')
    if (!delta[0] && !delta[1]) return office
    const moved = (p: Point): Point => [precision(p[0] + delta[0]), precision(p[1] + delta[1])]
    const wall = { ...original, from: moved(original.from), to: moved(original.to) }
    delete wall.auto
    const bounds = office.world.rooms[original.room].bounds
    if ([wall.from, wall.to].some(([x, z]) => !contains(bounds, x, z)))
      throw Error('창문을 사무실 바닥 안에 놓으세요.')
    if (Object.entries(walls).some(([key, other]) => key !== id && wallBlocksPane(other, wall.from, wall.to)))
      throw Error('다른 벽이나 창문과 겹칩니다.')
    if (reservedAreas(office).some(area => intersects(wall, area))) throw Error('출입구 또는 작업 위치를 막습니다.')
    walls[id] = wall
  } else {
    delete walls[id]
  }
  const world = { ...office.world, walls }
  if (original.auto) world.omittedWindowSlots = [...new Set([...(world.omittedWindowSlots ?? []), id])]
  return repairOfficeWindows({ ...office, world }).office
}

export const moveWindow = (office: Office, id: string, dx: number, dz: number) => editWindow(office, id, [dx, dz])
export const removeWindow = (office: Office, id: string) => editWindow(office, id)
