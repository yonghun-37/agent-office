import { reconcileRoomEnclosures } from './room-enclosures.js'
import { gridOffsets } from './nearest-placement.js'
import { assertOffice } from './validate.js'
import { siteAccess } from './access.js'
import { contains, gateApproach, itemBounds, showerFootprint, subtractIntervals, transform, zoneOf, type Interval } from './geometry.js'
import type { Bounds, Item, Office, Point } from './types.js'

type Wall = Office['world']['walls'][string]
const panelPitch = 1.5
const postWidth = 0.12
const partitionInset = 1
const legacyPaneWidth = 2.8
const legacyPitch = 4.5
const wallGap = 0.45
const maxSlots = 4096
const sides = [
  { name: 'north', along: 0, across: 1, high: false },
  { name: 'east', along: 1, across: 0, high: true },
  { name: 'south', along: 0, across: 1, high: true },
  { name: 'west', along: 1, across: 0, high: false },
] as const
const precision = (n: number) => Math.round(n * 1e5) / 1e5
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
  const box = lineBounds(from, to, (wall.kind === 'window' ? 0 : wallGap) + (wall.thickness ?? 0.12) / 2)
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

function itemReservations(item: Item, includeSmallItems = false) {
  const blocked: Bounds[] = []
  if (item.capabilities.includes('gown')) blocked.push(itemBounds({ ...item, footprint: showerFootprint }))
  else if (includeSmallItems || item.footprint || item.type.toLowerCase().includes('partition') || item.gateFor)
    blocked.push(itemBounds(item))
  for (const spot of item.workSpots) {
    const [x, , z] = transform(spot.offset, item.pose, item.scale)
    blocked.push(around([x, z], 0.25))
  }
  if (item.gateFor) {
    const [x, , z] = gateApproach(item)
    blocked.push(around([x, z], 0.4))
  }
  return blocked
}

function reservedAreas(office: Office, entrance: ReturnType<typeof siteAccess>['entrance']) {
  const blocked = Object.values(office.world.items).flatMap(item => itemReservations(item))
  if (entrance) blocked.push(around([entrance.x, entrance.z], 1.65))
  return blocked
}

type Side = typeof sides[number]['name']
type Axis = 0 | 1

interface ExteriorSegment {
  room: string
  side: Side
  from: Point
  to: Point
  entranceSide: boolean
  fabSide: boolean
}

const sizeError = '외벽 창문을 배치하기에는 바닥 범위가 너무 큽니다.'

function exteriorFloors(office: Office) {
  const { rooms } = office.world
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
  for (const { bounds, zone } of floors) {
    if (zone === 'cleanroom') continue
    if (bounds.some(n => !Number.isSafeInteger(Math.round(n * 1e5))) ||
        bounds[2] - bounds[0] > panelPitch * maxSlots || bounds[3] - bounds[1] > panelPitch * maxSlots)
      throw Error(sizeError)
  }
  return floors
}

function exteriorGeometry(office: Office, floors: ReturnType<typeof exteriorFloors>) {
  const { entrance } = siteAccess(office)
  const segments: ExteriorSegment[] = []
  for (const [index, floor] of floors.entries()) {
    if (floor.zone === 'cleanroom') continue
    for (const { name, along, across, high } of sides) {
      const edgeIndex = across + (high ? 2 : 0)
      const edge = floor.bounds[edgeIndex]
      const outward = edge + (high ? 0.01 : -0.01)
      const covered: Interval[] = []
      let fabSide = false
      for (const [i, other] of floors.entries()) {
        if (index === i || other.bounds[along] >= floor.bounds[along + 2] ||
            other.bounds[along + 2] <= floor.bounds[along]) continue
        const fab = other.zone === 'cleanroom'
        const touchesFab = fab && Math.abs(other.bounds[across + (high ? 0 : 2)] - edge) <= 0.02
        const beyondEdge = other.bounds[across] <= outward && other.bounds[across + 2] >= outward
        const sameEdge = other.bounds[edgeIndex] === edge && (i < index || fab)
        if (touchesFab || beyondEdge || sameEdge) {
          covered.push([other.bounds[along], other.bounds[along + 2]])
          if (fab) fabSide = true
        }
      }
      const entranceSide = entrance?.room === floor.id &&
        (across === 0 ? entrance.x : entrance.z) === edge &&
        Math.sign(entrance.outside[across * 2] - entrance.inside[across * 2]) === (high ? 1 : -1)
      for (const [start, end] of subtractIntervals([floor.bounds[along], floor.bounds[along + 2]], covered)) {
        segments.push({ room: floor.id, side: name, entranceSide, fabSide,
          from: along === 0 ? [start, edge] : [edge, start],
          to: along === 0 ? [end, edge] : [edge, end] })
      }
    }
  }
  return { segments, entrance }
}

export function officeExteriorSegments(office: Office) {
  return exteriorGeometry(office, exteriorFloors(office)).segments
}

// Project just the part of the wall that reaches the facade. A partition set
// back at the standard 1m room inset also needs an opaque post at its junction.
function wallIntervals(wall: Wall, along: Axis, across: Axis, edge: number): Interval[] {
  const delta = wall.to[across] - wall.from[across]
  const half = (wall.thickness ?? 0.12) / 2
  const band = (delta ? partitionInset : wallGap) + half
  if (!delta) {
    if (Math.abs(wall.from[across] - edge) > band) return []
    if (wall.kind === 'low') {
      const direction = Math.sign(wall.to[along] - wall.from[along])
      return wall.openings.map(opening => {
        const center = wall.from[along] + direction * opening.at
        return [center - opening.width / 2, center + opening.width / 2]
      })
    }
  }
  let start = 0, end = 1
  if (delta) {
    const a = (edge - band - wall.from[across]) / delta
    const b = (edge + band - wall.from[across]) / delta
    start = Math.max(0, Math.min(a, b))
    end = Math.min(1, Math.max(a, b))
    if (start > end) return []
  }
  const p = wall.from[along] + (wall.to[along] - wall.from[along]) * start
  const q = wall.from[along] + (wall.to[along] - wall.from[along]) * end
  return [[Math.min(p, q) - half, Math.max(p, q) + half]]
}

function windowSlots(office: Office, floors: ReturnType<typeof exteriorFloors>, omitted: Set<string>) {
  const { segments, entrance } = exteriorGeometry(office, floors)
  const areas = reservedAreas(office, entrance)
  const fixedWalls: Wall[] = [], movedWindows: Wall[] = []
  for (const [id, wall] of Object.entries(office.world.walls)) {
    if (wall.auto) continue
    if (wall.kind === 'window' && omitted.has(id)) movedWindows.push(wall)
    else fixedWalls.push(wall)
  }
  const slots = new Map<string, Wall>()
  let budget = maxSlots
  for (const segment of segments) {
    if (segment.entranceSide || segment.fabSide) continue
    const along = segment.from[0] === segment.to[0] ? 1 : 0
    const across = along === 0 ? 1 : 0
    const edge = segment.from[across]
    const blocked = fixedWalls.flatMap(wall => wallIntervals(wall, along, across, edge))
    for (const area of areas) {
      if (area[across] <= edge + 0.2 && area[across + 2] >= edge - 0.2)
        blocked.push([area[along], area[along + 2]])
    }
    const prefix = 'window-' + segment.room + '-' + segment.side + '-'
    const holes: Interval[] = []
    for (const id of omitted) {
      if (!id.startsWith(prefix)) continue
      const suffix = id.slice(prefix.length)
      // Persist both ends of an editable panel so its exact footprint stays
      // reserved even after a resize. R21/R25 panes always measured 2.8m.
      if (suffix.startsWith('panel-')) {
        const [a, b] = suffix.slice(6).split('_').map(Number)
        if (Number.isFinite(a) && Number.isFinite(b) && b > a) holes.push([a, b])
      } else {
        const start = suffix.startsWith('at-') ? Number(suffix.slice(3)) :
          /^-?\d+$/.test(suffix) ? 0.6 + Number(suffix) * legacyPitch : NaN
        if (Number.isFinite(start)) holes.push([precision(start), precision(start + legacyPaneWidth)])
      }
    }
    for (const wall of movedWindows) {
      // An edited parallel panel can sit just inside the room. Only a panel
      // that still touches the facade occupies glass on the exterior.
      if (wall.from[across] === wall.to[across] &&
          Math.abs(wall.from[across] - edge) > (wall.thickness ?? .12) / 2) continue
      holes.push(...wallIntervals(wall, along, across, edge))
    }
    for (const [left, right] of subtractIntervals([segment.from[along], segment.to[along]], blocked)) {
      const start = precision(left + postWidth), end = precision(right - postWidth)
      if (end - start < .25) continue
      const count = Math.max(1, Math.round((end - start) / panelPitch))
      if (count > budget) throw Error(sizeError)
      budget -= count
      const width = (end - start) / count
      for (let i = 0; i < count; i++) {
        const panel: Interval = [precision(start + i * width), precision(start + (i + 1) * width)]
        for (const [a, b] of subtractIntervals(panel, holes)) {
          if (b - a < postWidth) continue
          const from: Point = along === 0 ? [a, edge] : [edge, a]
          const to: Point = along === 0 ? [b, edge] : [edge, b]
          slots.set(prefix + 'panel-' + a + '_' + b,
            { kind: 'window', room: segment.room, from, to, openings: [], auto: true })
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
  const floors = exteriorFloors(office)
  office = reconcileRoomEnclosures(office)
  const added: string[] = []
  const updated: string[] = []
  const removed: string[] = []
  const walls = { ...office.world.walls }
  const omitted = new Set(office.world.omittedWindowSlots ?? previous?.world.omittedWindowSlots)
  let slots = windowSlots(office, floors, omitted)

  if (previous) {
    // A floor edit can move a slot or remove it. Compare a directly saved
    // pane to both its old position and its expected position on the new floor.
    const missing = [...slots].filter(([id]) => !walls[id])
    for (const [id, old] of Object.entries(previous.world.walls)) {
      if (!old.auto) continue
      const incoming = walls[id]
      const expected = slots.get(id)
      if (!incoming) {
        // An older editor can delete an R21 grid pane just as its row is
        // recentered. A pre-repaired resize already contains its replacements.
        const along = old.from[0] === old.to[0] ? 1 : 0
        const face = sides.find(side => id.startsWith('window-' + old.room + '-' + side.name + '-'))
        if (expected || (face && missing.some(([key, pane]) =>
          key.startsWith('window-' + old.room + '-' + face.name + '-') &&
          pane.from[along] < old.to[along] && pane.to[along] > old.from[along]))) omitted.add(id)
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
    if (updated.length || omitted.size !== (office.world.omittedWindowSlots?.length ?? 0))
      slots = windowSlots({ ...office, world: { ...office.world, walls } }, floors, omitted)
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

function movedPane(wall: Wall, dx: number, dz: number): Wall {
  const point = ([x, z]: Point): Point => [precision(x + dx), precision(z + dz)]
  const moved = { ...wall, from: point(wall.from), to: point(wall.to) }
  delete moved.auto
  return moved
}

function paneObstacles(office: Office, id: string) {
  const bounds = office.world.rooms[office.world.walls[id].room].bounds
  const others = Object.entries(office.world.walls).filter(([key]) => key !== id).map(([, wall]) => wall)
  const areas = reservedAreas(office, siteAccess(office).entrance)
  return (wall: Wall) => {
    if ([wall.from, wall.to].some(([x, z]) => !contains(bounds, x, z)))
      return '창문을 사무실 바닥 안에 놓으세요.'
    if (others.some(other => wallBlocksPane(other, wall.from, wall.to))) return '다른 벽이나 창문과 겹칩니다.'
    if (areas.some(area => intersects(wall, area))) return '출입구 또는 작업 위치를 막습니다.'
  }
}

// A resize can leave a short, authored wall beyond the new edge even though
// both endpoints originally sat inside the room. Generated panes and partitions
// are rebuilt from the final walls and do not reserve a slot here.
export function reseatAuthoredWalls(office: Office, previous: Office): Office {
  const walls = { ...office.world.walls }
  const authored = Object.keys(walls).filter(id => !walls[id].auto && !walls[id].generatedEnclosure)
  if (!authored.length) return office
  const obstacles = (layout: Office) => {
    const areas = Object.entries(layout.world.items).map(([id, item]) =>
      [id, itemReservations(item, true)] as const)
    const entrance = siteAccess(layout).entrance
    if (entrance) areas.push(['\0entrance', [around([entrance.x, entrance.z], 1.65)]])
    return areas
  }
  const before = obstacles(previous), after = obstacles(office)
  const hits = (id: string, pane: Wall, areas: typeof before, fixed: typeof walls) => {
    const blocked = new Set<string>()
    for (const [key, boxes] of areas)
      if (boxes.some(b => intersects(pane, b))) blocked.add('item/' + key)
    for (const key of authored)
      if (key !== id && fixed[key] && wallBlocksPane(fixed[key], pane.from, pane.to)) blocked.add('wall/' + key)
    return blocked
  }
  let changed = false
  for (const id of authored) {
    const original = previous.world.walls[id], wall = walls[id], room = office.world.rooms[wall.room]
    if (!original || room === previous.world.rooms[wall.room]) continue
    const fits = [wall.from, wall.to].every(([x, z]) => contains(room.bounds, x, z))
    // Keep a wall that already follows its original floor edge, even when the
    // resize closes the clearance to another wall at the end of the segment.
    const oldBounds = previous.world.rooms[wall.room].bounds
    if (fits && room.bounds.some((edge, i) => {
      const axis = i % 2
      return wall.from[axis] === precision(edge) && wall.to[axis] === precision(edge) &&
        original.from[axis] === precision(oldBounds[i]) && original.to[axis] === precision(oldBounds[i])
    })) continue
    const oldHits = hits(id, original, before, previous.world.walls)
    if (fits && [...hits(id, wall, after, walls)].every(key => oldHits.has(key))) continue
    const length = Math.hypot(wall.to[0] - wall.from[0], wall.to[1] - wall.from[1])
    const candidates: { wall: Wall; distance: number; parallel: boolean }[] = []
    for (const { along, across, high } of sides) {
      const line = room.bounds[across + (high ? 2 : 0)]
      const min = room.bounds[along], max = room.bounds[along + 2] - length
      if (max < min - 1e-8 || !length) continue
      const target = Math.max(min, Math.min(max, (wall.from[along] + wall.to[along] - length) / 2))
      const starts = new Set([target, min, max])
      for (let cell = Math.ceil(Math.max(min, target - 24) * 4); cell <= Math.min(max, target + 24) * 4; cell++)
        starts.add(cell / 4)
      for (const start of starts) {
        const ends = wall.from[along] <= wall.to[along] ? [start, start + length] : [start + length, start]
        const point = (v: number): Point => along === 0 ? [precision(v), line] : [line, precision(v)]
        const from = point(ends[0]), to = point(ends[1])
        const distance = (from[0] - wall.from[0]) ** 2 + (from[1] - wall.from[1]) ** 2 +
          (to[0] - wall.to[0]) ** 2 + (to[1] - wall.to[1]) ** 2
        candidates.push({ wall: { ...wall, from, to }, distance, parallel: wall.from[across] === wall.to[across] })
      }
    }
    candidates.sort((a, b) => a.distance - b.distance || Number(b.parallel) - Number(a.parallel))
    const found = candidates.find(c => !hits(id, c.wall, after, walls).size)
    if (!found) throw Error('가까운 벽면에 출입구나 창문을 놓을 공간이 없습니다.')
    walls[id] = found.wall
    changed = true
  }
  return changed ? { ...office, world: { ...office.world, walls } } : office
}

function updatePane(office: Office, id: string, pane?: Wall) {
  const walls = { ...office.world.walls }
  if (pane) walls[id] = pane
  else delete walls[id]
  const world = { ...office.world, walls }
  if (office.world.walls[id].auto)
    world.omittedWindowSlots = [...new Set([...(world.omittedWindowSlots ?? []), id])]
  return repairOfficeWindows({ ...office, world }).office
}

function requirePane(office: Office, id: string) {
  const pane = office.world.walls[id]
  if (pane?.kind !== 'window') throw Error('창문을 선택하세요.')
  return pane
}

export function moveWindow(office: Office, id: string, dx: number, dz: number) {
  const original = requirePane(office, id)
  if (![dx, dz].every(Number.isFinite)) throw Error('올바른 좌표를 입력하세요.')
  if (!dx && !dz) return office
  const pane = movedPane(original, dx, dz)
  const problem = paneObstacles(office, id)(pane)
  if (problem) throw Error(problem)
  return updatePane(office, id, pane)
}

export function resolveWindowMove(office: Office, id: string, dx: number, dz: number) {
  const original = requirePane(office, id)
  if (![dx, dz].every(Number.isFinite)) throw Error('올바른 좌표를 입력하세요.')
  const blocked = paneObstacles(office, id)
  for (const [x, z] of gridOffsets(12)) {
    if (dx + x === 0 && dz + z === 0) return office
    const pane = movedPane(original, dx + x, dz + z)
    if (blocked(pane)) continue
    const next = updatePane(office, id, pane)
    try {
      assertOffice(next)
      return next
    } catch {
      // The window can clear its wall yet block a route through the room.
    }
  }
  throw Error('가까운 곳에 창문을 놓을 자리가 없습니다.')
}

export function removeWindow(office: Office, id: string) {
  requirePane(office, id)
  return updatePane(office, id)
}
