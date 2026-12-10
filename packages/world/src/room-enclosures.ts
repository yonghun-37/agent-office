import { siteAccess, wallPieces } from './access.js'
import { gateApproach, itemBounds, showerFootprint, subtractIntervals, transform, zoneOf, type Interval } from './geometry.js'
import { officeWalkingComponents } from './paths.js'
import type { Bounds, Office, Point, Position, Room } from './types.js'

type Wall = Office['world']['walls'][string]
type RoomEntry = [string, Room]
const directions = [
  { name: 'west', axis: 0, along: 1, sign: -1 },
  { name: 'east', axis: 0, along: 1, sign: 1 },
  { name: 'north', axis: 1, along: 0, sign: -1 },
  { name: 'south', axis: 1, along: 0, sign: 1 },
] as const
type Face = (typeof directions)[number] & { line: number; span: Interval }
type Door = { wall: Wall; opening: Wall['openings'][number]; score: number }

const enclosedKinds = new Set(['meeting', 'lounge', 'analysis', 'archive'])
const pad = ([x, z, ex, ez]: Bounds, margin: number): Bounds => [x - margin, z - margin, ex + margin, ez + margin]
const overlaps = (a: Interval, b: Interval) => a[0] < b[1] && a[1] > b[0]

function reservedFloor(office: Office, authored: Wall[]) {
  const areas: Bounds[] = []
  for (const item of Object.values(office.world.items)) {
    if (zoneOf(office, item.room) !== 'office') continue
    if (item.capabilities.includes('gown')) areas.push(itemBounds({ ...item, footprint: showerFootprint }))
    else if (item.footprint) areas.push(itemBounds(item))
    for (const spot of item.workSpots) {
      const [x, , z] = transform(spot.offset, item.pose, item.scale)
      areas.push(pad([x, z, x, z], 0.35))
    }
    if (item.gateFor) {
      const [x, , z] = gateApproach(item)
      areas.push(pad([x, z, x, z], 0.5))
    }
  }
  for (const wall of authored) {
    const [x, z] = wall.from
    const dx = wall.to[0] - x, dz = wall.to[1] - z
    const length = Math.hypot(dx, dz)
    for (const opening of wall.openings) {
      const a = (opening.at - opening.width / 2) / length, b = (opening.at + opening.width / 2) / length
      areas.push(pad([
        x + Math.min(a * dx, b * dx), z + Math.min(a * dz, b * dz),
        x + Math.max(a * dx, b * dx), z + Math.max(a * dz, b * dz),
      ], 0.35))
    }
  }
  const { entrance } = siteAccess(office)
  if (entrance) areas.push(pad([entrance.x, entrance.z, entrance.x, entrance.z], 1.4))
  return areas
}

function areaSpans(areas: Bounds[], { axis, along, line }: Face, clearance: number): Interval[] {
  return areas.filter(b => b[axis] - clearance <= line && b[axis + 2] + clearance >= line)
    .map(b => [b[along] - clearance, b[along + 2] + clearance])
}

function availableFace(face: Face, id: string, rooms: RoomEntry[], walls: Wall[], areas: Bounds[]) {
  const { axis, along, line, sign, span } = face
  // Old room floors can project beyond the building. The shell owns each exposed section.
  const outside = line + sign * 0.05
  const floors: Interval[] = rooms.filter(([key, r]) => key !== id && r.bounds[axis] <= outside && r.bounds[axis + 2] >= outside)
    .map(([, r]) => [r.bounds[along], r.bounds[along + 2]])
  const cuts = subtractIntervals(span, floors)
  const own: Interval[] = []
  let hasDoor = false
  for (const wall of walls) {
    if (wall.from[axis] !== wall.to[axis] || Math.abs(wall.from[axis] - line) > (wall.thickness ?? 0.12) / 2 + 0.05)
      continue
    const extent: Interval = [Math.min(wall.from[along], wall.to[along]), Math.max(wall.from[along], wall.to[along])]
    cuts.push(extent)
    if (wall.room === id) {
      own.push(extent)
      if (wall.openings.length && floors.some(floor => overlaps(floor, extent))) hasDoor = true
    }
  }
  // Catalog meeting and lounge entrances are gaps between authored wall segments.
  if (own.length > 1) {
    const extent: Interval = [Math.min(...own.map(s => s[0])), Math.max(...own.map(s => s[1]))]
    for (const gap of subtractIntervals(extent, own)) {
      cuts.push(gap)
      if (gap[1] - gap[0] >= 1 && floors.some(floor => overlaps(floor, gap))) hasDoor = true
    }
  }
  cuts.push(...areaSpans(areas, face, 0.25))
  return { hasDoor, spans: subtractIntervals(span, cuts).filter(([a, b]) => b - a >= 0.3) }
}

function preferredDoor(face: Face, wall: Wall, parentId: string, parent: Bounds, neighbours: Room[], obstacles: Bounds[]) {
  const { along, axis, line, sign, span } = face
  const start = wall.from[along], end = wall.to[along]
  const centre = (span[0] + span[1]) / 2
  const far = axis + (sign > 0 ? 2 : 0), near = axis + (sign > 0 ? 0 : 2)
  const beyond = neighbours.filter(r => sign * (r.bounds[far] - line) > 0)
  // A long side strip beside an adjacent pod need not outrank a full two-way
  // aisle. Once both have clearance, prefer the more centred door.
  const besidePod = beyond.some(r => typeof r.podSeats === 'number' &&
    Math.abs(r.bounds[near] - line) <= 1.25 && overlaps(span, [r.bounds[along], r.bounds[along + 2]]))
  // An aisle may begin partway along an edge shared with another room.
  const corners = beyond.flatMap(r => [r.bounds[along], r.bounds[along + 2]]).filter(v => v > start && v < end)
  const breaks = [start, ...new Set(corners.sort((a, b) => a - b)), end]
  const blocked = areaSpans(obstacles, face, 0.8)
  let best: Door | undefined
  for (let j = 1; j < breaks.length; j++) {
    for (const [lo, hi] of subtractIntervals([breaks[j - 1], breaks[j]], blocked)) {
      const width = Math.min(2.5, hi - lo)
      if (width < 0.8) continue
      const at = Math.max(lo + width / 2, Math.min(hi - width / 2, centre))
      let aisle = sign * (parent[far] - line)
      for (const { bounds } of beyond) {
        if (bounds[along] < at && at < bounds[along + 2]) aisle = Math.min(aisle, sign * (bounds[near] - line))
      }
      const score = Math.min(besidePod ? 3 : 6, aisle) + width / 4 - Math.abs(at - centre) / (span[1] - span[0])
      if (!best || score > best.score) best = { wall, score, opening: { at: at - start, width, toRoom: parentId } }
    }
  }
  return best
}

// Each optional opening joins the walking components on its two sides. Follow the fewest
// additional doors from the lobby to each work spot. An unrelated sealed room stays sealed.
function throughDoors(office: Office, doors: Door[]): number[] {
  const required = Object.entries(office.world.items).flatMap(([id, item]) =>
    zoneOf(office, item.room) !== 'office' || item.visitable === false ? [] :
      item.workSpots.filter(spot => spot.use !== 'exit').map(spot => id + '/' + spot.id))
  if (!required.length || !doors.length) return []
  const approaches = doors.flatMap(({ wall, opening }, i) => {
    const along = wall.from[0] === wall.to[0] ? 1 : 0
    return [-1, 1].map(side => {
      const [x, z] = wall.from
      // Both approaches are outside the wall thickness and walking radius (0.24 m).
      const position: Position = along === 0 ? [x + opening.at, 0, z + side * 0.32] :
        [x + side * 0.32, 0, z + opening.at]
      return { id: '\0door/' + i + '/' + side, position }
    })
  })
  const component = officeWalkingComponents(office, approaches)
  const start = component.get('entrance/inside') ?? component.get(required[0])
  if (!start) return []
  const crossings = new Map<string, { to: string; door: number }[]>()
  for (let i = 0; i < doors.length; i++) {
    const a = component.get(approaches[2 * i].id), b = component.get(approaches[2 * i + 1].id)
    if (!a || !b || a === b) continue
    if (!crossings.has(a)) crossings.set(a, [])
    if (!crossings.has(b)) crossings.set(b, [])
    crossings.get(a)!.push({ to: b, door: i })
    crossings.get(b)!.push({ to: a, door: i })
  }
  const previous = new Map<string, { from: string; door: number }>()
  const reached = new Set([start])
  for (const from of reached) {
    for (const { to, door } of crossings.get(from) ?? []) {
      if (reached.has(to)) continue
      reached.add(to)
      previous.set(to, { from, door })
    }
  }
  const needed = new Set<number>()
  for (const id of required) {
    let at = component.get(id)
    while (at && previous.has(at)) {
      const step = previous.get(at)!
      needed.add(step.door)
      at = step.from
    }
  }
  return [...needed]
}

// Editing and saving a layout repeatedly rechecks the same geometry. Compare its contents
// because editor callers can also mutate rooms/items in place.
let lastRoutes: { geometry: string; doors: number[] } | undefined

function preserveThroughRoutes(office: Office, candidates: Door[]) {
  const optional = candidates.filter(door => !door.wall.openings.length)
  if (!optional.length) return
  const geometry = JSON.stringify(office.world)
  if (lastRoutes?.geometry !== geometry) lastRoutes = { geometry, doors: throughDoors(office, optional) }
  for (const index of lastRoutes.doors) optional[index].wall.openings.push(optional[index].opening)
}

function samePartition(a: Wall, b: Wall | undefined) {
  return !!b && a.room === b.room && a.kind === b.kind && a.thickness === b.thickness &&
    a.from.every((v, i) => v === b.from[i]) && a.to.every((v, i) => v === b.to[i]) &&
    a.openings.length === b.openings.length && a.openings.every((door, i) => {
      const other = b.openings[i]
      return door.at === other.at && door.width === other.width && door.toRoom === other.toRoom
    })
}

export function reconcileRoomEnclosures(office: Office): Office {
  const { rooms, walls } = office.world
  const entries = Object.entries(rooms).filter(([id]) => zoneOf(office, id) === 'office')
  const enclosed = entries.filter(([, r]) => r.parent && enclosedKinds.has(r.kind))
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
  const existing = Object.entries(walls).filter(([, w]) => w.generatedEnclosure)
  if (!enclosed.length && !existing.length) return office
  const retained = Object.fromEntries(Object.entries(walls).filter(([, w]) => !w.generatedEnclosure))
  const fixed = Object.values(retained).filter(w => !w.auto && zoneOf(office, w.room) === 'office')
  const areas = reservedFloor({ ...office, world: { ...office.world, walls: retained } }, fixed)
  const obstacles = [...areas, ...fixed.flatMap(wallPieces)]
  const generated: Record<string, Wall> = {}
  const doors: Door[] = []
  for (const [id, room] of enclosed) {
    const parentId = room.parent!
    const neighbours = entries.filter(([key, r]) => key !== id && r.parent).map(([, r]) => r)
    const candidates: Door[] = []
    let hasDoor = false
    for (const direction of directions) {
      const { axis, along, sign, name } = direction
      const line = room.bounds[axis + (sign > 0 ? 2 : 0)]
      const face: Face = { ...direction, line, span: [room.bounds[along], room.bounds[along + 2]] }
      const available = availableFace(face, id, entries, fixed, areas)
      hasDoor ||= available.hasDoor
      for (const [index, [a, b]] of available.spans.entries()) {
        const point = (v: number): Point => along === 0 ? [v, line] : [line, v]
        const wall: Wall = { room: id, kind: 'glass', from: point(a), to: point(b), openings: [], generatedEnclosure: true }
        let key = 'enclosure-' + id + '-' + name + (index ? '-' + index : '')
        while (Object.hasOwn(retained, key) || Object.hasOwn(generated, key)) key += '-1'
        generated[key] = wall
        fixed.push(wall)
        const candidate = preferredDoor(face, wall, parentId, rooms[parentId].bounds, neighbours, obstacles)
        if (candidate) candidates.push(candidate)
      }
    }
    candidates.sort((a, b) => b.score - a.score)
    if (!hasDoor && candidates.length) candidates[0].wall.openings.push(candidates[0].opening)
    doors.push(...candidates)
  }
  const result = { ...office, world: { ...office.world, walls: { ...retained, ...generated } } }
  preserveThroughRoutes(result, doors)
  return existing.length === Object.keys(generated).length && existing.every(([id, wall]) => samePartition(wall, generated[id]))
    ? office : result
}
