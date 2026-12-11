import { disconnectedDocks } from './oht.js'
import { unreachableWorkSpot } from './paths.js'
import { fabContactFaces, fabGeometryChanged, requireFabContact, showerOnContact, wallPieces, type FabContact } from './access.js'
import { contains, itemBounds, showerFootprint, subtractIntervals, transform, zoneOf } from './geometry.js'
import type { Bounds, GateSide, Item, Office, Point, Position } from './types.js'

const sides: GateSide[] = ['entry', 'exit']
const overlap = (a: Bounds, b: Bounds) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]
const sideLabel = (side: GateSide) => side === 'entry' ? '사무실 쪽' : '팹 쪽'
const round = (n: number) => Math.round(n * 1e5) / 1e5
const chamberBounds = (item: Item) => itemBounds({ ...item, footprint: showerFootprint })
const onFloor = (area: Bounds, box: Bounds) => contains(area, box[0], box[1]) && contains(area, box[2], box[3])

function floorCovers(floors: Bounds[], box: Bounds) {
  if (floors.some(floor => onFloor(floor, box))) return true
  const cuts = [box[0], box[2], ...floors.flatMap(f => [f[0], f[2]]).filter(x => x > box[0] && x < box[2])]
    .sort((a, b) => a - b)
  return cuts.slice(1).every((end, i) => {
    const x = (cuts[i] + end) / 2
    return !subtractIntervals([box[1], box[3]], floors.filter(f => x >= f[0] && x <= f[2])
      .map(f => [f[1], f[3]])).length
  })
}

function showerWalls(office: Office, reserveDoors = false) {
  return Object.values(office.world.walls).flatMap(w =>
    wallPieces(reserveDoors && w.openings.length ? { ...w, openings: [] } : w))
}

function obstructed(office: Office, box: Bounds, showerId: string, reserveDoors = false) {
  return Object.entries(office.world.items).some(([id, i]) => {
    if (id === showerId) return false
    const body = i.capabilities.includes('gown') ? chamberBounds(i) : itemBounds(i)
    return overlap(box, body) || i.workSpots.some(s => {
      const [x, , z] = transform(s.offset, i.pose, i.scale)
      return contains(box, x, z)
    })
  }) || showerWalls(office, reserveDoors).some(b => overlap(box, b))
}

function gateAt(office: Office, showerId: string, side: GateSide, reserveDoors: boolean, previousDistance?: number): Item | undefined {
  const shower = office.world.items[showerId]
  const spot = shower.workSpots.find(s => s.use === side)
  if (!spot) return
  const [x, y, z] = transform(spot.offset, shower.pose, shower.scale)
  const dx = x - shower.pose[0], dz = z - shower.pose[2]
  const distance = Math.hypot(dx, dz)
  if (!distance) return
  const minimum = showerFootprint[2] * (shower.scale?.[0] ?? 1) + 0.8
  const preferred = Math.max(previousDistance ?? distance, minimum)
  const yaw = round((Math.atan2(dx, dz) * 180 / Math.PI + 360) % 360)
  // Try the original work spot, then move towards the chamber when an outlying
  // gate pedestal would hit a cabinet. Keep the reader and its lane clear.
  const distances = new Set([preferred])
  for (let step = 1; step <= 4 && preferred - step * 0.25 > minimum; step++)
    distances.add(preferred - step * 0.25)
  distances.add(minimum)
  for (const separation of distances) {
    const gate: Item = {
      type: 'speedGate',
      label: shower.label + ' · ' + sideLabel(side) + ' 스피드게이트',
      room: shower.room,
      gateFor: showerId,
      gateSide: side,
      pose: [
        round(shower.pose[0] + dx / distance * separation),
        y,
        round(shower.pose[2] + dz / distance * separation),
        yaw,
      ],
      footprint: [-1, -0.72, 1, 0.72],
      visitable: false,
      workSpots: [],
      tags: [],
      capabilities: [],
      oht: false,
    }
    const body = itemBounds(gate)
    const approach = itemBounds({ ...gate, footprint: [-0.2, -0.72, 0.2, 1.26] })
    const zone = side === 'entry' ? 'office' : 'cleanroom'
    const roots = Object.entries(office.world.rooms).filter(([id, room]) => !room.parent && zoneOf(office, id) === zone)
    const room = roots.find(([, r]) => contains(r.bounds, gate.pose[0], gate.pose[2]))
    const floors = roots.map(([, r]) => r.bounds)
    if (!room || !floorCovers(floors, body) || !floorCovers(floors, approach) ||
        obstructed(office, body, showerId, reserveDoors)) continue
    const lane = itemBounds({ ...gate, footprint: [-0.2, -separation, 0.2, 1.26] })
    if (obstructed(office, lane, showerId, reserveDoors)) continue
    gate.room = room[0]
    return gate
  }
}

type GateOptions = {
  restoreOmitted?: boolean
  reserveDoors?: boolean
  preview?: boolean
  previous?: { id: string; item: Item; distance: number }[]
}

function install(office: Office, id: string, gate: Item): Office {
  const items = { ...office.world.items, [id]: gate }
  const shower = items[gate.gateFor!]
  if (shower.omittedGateSides?.includes(gate.gateSide!)) {
    const copy: Item = { ...shower, omittedGateSides: shower.omittedGateSides.filter(s => s !== gate.gateSide) }
    if (!copy.omittedGateSides?.length) delete copy.omittedGateSides
    items[gate.gateFor!] = copy
  }
  return { ...office, world: { ...office.world, items } }
}

function blockedRoute(office: Office) {
  if (unreachableWorkSpot(office)) return '작업 동선'
  if (disconnectedDocks(office).length) return 'OHT 동선'
}

export function repairShowerGates(source: Office, showerIds?: string[], options: GateOptions = {}) {
  let office = source
  const added: string[] = []
  const warnings: string[] = []
  for (const [id, shower] of Object.entries(source.world.items)) {
    if (!shower.capabilities.includes('gown') || (showerIds && !showerIds.includes(id))) continue
    for (const side of sides) {
      if (!options.restoreOmitted && shower.omittedGateSides?.includes(side)) continue
      if (Object.values(office.world.items).some(i => i.gateFor === id && i.gateSide === side)) continue
      const previous = options.previous?.find(({ item }) => item.gateFor === id && item.gateSide === side)
      const gate = gateAt(office, id, side, options.reserveDoors ?? false, previous?.distance)
      if (!gate) {
        warnings.push(shower.label + ' ' + sideLabel(side) + ' 스피드게이트를 놓을 공간이 부족합니다.')
        continue
      }
      const base = previous?.id ?? (id + '-gate-' + side)
      if (previous) gate.label = previous.item.label
      let key = base
      for (let i = 2; Object.hasOwn(office.world.items, key); i++) key = base + '-' + i
      office = install(office, key, gate)
      added.push(key)
    }
  }
  // A body can fit while blocking the only aisle to another workplace.
  // Usually all gates fit together. Retry each one only for a disconnected result.
  if (!options.preview && added.length && blockedRoute(office)) {
    const candidates = office.world.items
    office = source
    for (const key of added.splice(0)) {
      const next = install(office, key, candidates[key])
      const blocked = blockedRoute(next)
      if (blocked) {
        warnings.push(candidates[key].label + '가 ' + blocked + '을 막아 설치하지 못했습니다.')
      } else {
        office = next
        added.push(key)
      }
    }
  }
  return { office, added, warnings }
}

function properFloor(office: Office, [x, , z]: Position, side: GateSide) {
  const floors = Object.values(office.world.rooms).filter(r => !r.parent && (r.kind === 'cleanroom') === (side === 'exit'))
  return floorCovers(floors.map(r => r.bounds), [x - 0.01, z - 0.01, x + 0.01, z + 0.01])
}
export function checkShower(office: Office, id: string, reserveDoors = false) {
  const shower = office.world.items[id]
  const [x, , z] = shower.pose
  const centered = (clean: boolean) => Object.values(office.world.rooms).some(r =>
    !r.parent && (r.kind === 'cleanroom') === clean && contains(r.bounds, x, z))
  if (!centered(true) || !centered(false) || !sides.every(side => {
    const spot = shower.workSpots.find(s => s.use === side)
    return spot && properFloor(office, transform(spot.offset, shower.pose, shower.scale), side)
  })) throw Error('에어샤워 입구와 출구가 사무실과 팹을 연결하도록 경계에 놓으세요.')
  const body = chamberBounds(shower)
  // The chamber has its own passage in the derived separating wall. Authored walls remain solid.
  if (obstructed(office, body, id, reserveDoors)) throw Error('에어샤워가 다른 설비나 벽과 겹칩니다.')
}

/** Keep drag jitter perpendicular to the current shared edge from dislodging the doorway. */
export function snapShowerMove(office: Office, shower: Item, delta: Point) {
  for (const { axis, along, boundary, min, max } of fabContactFaces(office)) {
    if (Math.abs(shower.pose[axis * 2] - boundary) > 0.02 || Math.abs(delta[axis]) > 0.75) continue
    const target = shower.pose[along * 2] + delta[along]
    if (target < min || target > max) continue
    delta[axis] = boundary - shower.pose[axis * 2]
  }
}

function hasGatePair(office: Office, id: string, face: FabContact) {
  return sides.every(side => Object.values(office.world.items).some(g =>
    g.gateFor === id && g.gateSide === side && (side === 'entry' ? face.officeRooms.includes(g.room) : g.room === face.fab)))
}

/** A shower spans two floor types. A drop picks the nearest available point on their shared edge. */
export function placeShower(office: Office, template: Item, preferred?: Point, options: GateOptions & {
  contact?: FabContact
  maxDistance?: number
  nearest?: boolean
  id?: string
  reservedIds?: ReadonlySet<string>
  accept?: (office: Office, chamberOnly: Office) => boolean
} = {}) {
  const candidates: { room: string; pose: Item['pose']; distance: number }[] = []
  const pad = showerFootprint[3] * (template.scale?.[2] ?? 1) + 0.01
  const obstacles = [
    ...showerWalls(office, !!options.contact),
    ...Object.values(office.world.items).flatMap(i => [
      i.capabilities.includes('gown') ? chamberBounds(i) : itemBounds(i),
      ...i.workSpots.map(spot => {
        const [x, , z] = transform(spot.offset, i.pose, i.scale)
        return [x, z, x, z] as Bounds
      }),
    ]),
  ]
  for (const edge of options.contact ? [options.contact] : fabContactFaces(office)) {
    const { axis, along, forward, boundary } = edge
    const min = round(edge.min + pad), max = round(edge.max - pad)
    if (max < min) continue
    const target = Math.max(min, Math.min(max, preferred?.[along] ?? min))
    const positions = new Set([target, min, max])
    // Gate readers need more room than the chamber. Probe the neighbouring
    // grid points as well as obstacle ends when following an edited floor.
    if (options.nearest) {
      const start = Math.ceil(Math.max(min, target - 24) * 4)
      const end = Math.floor(Math.min(max, target + 24) * 4)
      for (let i = start; i <= end; i++) positions.add(i / 4)
    }
    const priorities = new Map<number, number>()
    if (options.contact) {
      const reach = Math.max(...template.workSpots.map(s => Math.abs(s.offset[0]))) * (template.scale?.[0] ?? 1) + 1.26
      const occupied = obstacles.filter(b => b[axis] <= boundary + reach && b[axis + 2] >= boundary - reach)
      const stretches = subtractIntervals([edge.min, edge.max], occupied.map(b => [b[along], b[along + 2]]))
        .filter(([a, b]) => b - a >= 2 * pad)
        .sort(([a, b], [c, d]) => (d - c) - (b - a))
      const corridors = Object.values(office.world.rooms).filter(r => r.parent && zoneOf(office, r.parent) === 'office' &&
        (r.kind === 'corridor' || r.tags?.includes('corridor')) && Math.abs(r.bounds[axis + (forward ? 2 : 0)] - boundary) <= 0.25)
      for (const [rank, [a, b]] of stretches.entries()) {
        const middle = round((a + b) / 2)
        positions.add(middle)
        priorities.set(middle, rank * 2 + 1)
        for (const corridor of corridors) {
          const aligned = round((corridor.bounds[along] + corridor.bounds[along + 2]) / 2)
          if (aligned < a + pad || aligned > b - pad) continue
          positions.add(aligned)
          priorities.set(aligned, rank * 2)
        }
      }
    }
    // The nearest free position is the drop, an end of the shared edge, or the
    // first spot beyond an obstacle. This search is independent of floor length.
    for (const obstacle of obstacles) {
      for (const v of [obstacle[along] - pad, obstacle[along + 2] + pad]) {
        if (v > min && v < max) positions.add(round(v))
      }
    }
    const yaw = axis === 0 ? (forward ? 0 : 180) : (forward ? 270 : 90)
    for (const v of positions) {
      const x = axis === 0 ? boundary : v, z = axis === 0 ? v : boundary
      if (options.maxDistance !== undefined && preferred && Math.hypot(x - preferred[0], z - preferred[1]) > options.maxDistance) continue
      const room = edge.officeRooms.find(id => contains(office.world.rooms[id].bounds, x, z)) ?? edge.room
      candidates.push({ room, pose: [x, 0, z, yaw], distance: options.contact && !options.nearest ? priorities.get(v) ?? priorities.size * 2 + Math.abs(v - (min + max) / 2) :
        preferred ? Math.hypot(x - preferred[0], z - preferred[1]) : v - min })
    }
  }
  let n = 1
  while (Object.hasOwn(office.world.items, 'airlock-' + n) || options.reservedIds?.has('airlock-' + n)) n++
  const id = options.id ?? 'airlock-' + n
  for (const { room, pose } of candidates.sort((a, b) => a.distance - b.distance)) {
    const item = { ...template, label: options.id ? template.label : '에어샤워 ' + n, room, pose }
    if (!options.id || options.restoreOmitted) delete item.omittedGateSides
    delete item.bay
    const next = { ...office, world: { ...office.world, items: { ...office.world.items, [id]: item } } }
    try { checkShower(next, id, !!options.contact) } catch { continue }
    const result = repairShowerGates(next, [id], { ...options, reserveDoors: !!options.contact })
    if (options.contact && (!showerOnContact(next, item, options.contact) ||
        !hasGatePair(result.office, id, options.contact))) continue
    if (options.accept && !options.accept(result.office, next)) continue
    return { ...result, id }
  }
  throw Error('사무실과 팹 사이에 에어샤워를 놓을 빈 경계가 없습니다.')
}

const defaultShower: Item = {
  type: 'airlock', label: '에어샤워', room: '', pose: [0, 0, 0, 0], asset: '/assets/airlock.glb',
  capabilities: ['gown'], tags: [], oht: false,
  workSpots: [
    { id: 'entry', use: 'entry', offset: [-3.8, 0, 0], yawDeg: 90 },
    { id: 'exit', use: 'exit', offset: [3.2, 0, 0], yawDeg: -90 },
  ],
}

function fitsFace(office: Office, shower: Item, face: FabContact) {
  const box = chamberBounds(shower)
  return showerOnContact(office, shower, face) &&
    box[face.along] >= face.min - 1e-8 && box[face.along + 2] <= face.max + 1e-8
}

/** Reconcile the chambers after editing building geometry. Gate placement reuses the R19 lane checks. */
export function repairFabAccess(source: Office, previous = source, { keepPrevious = false, preview = false, followFixtures = false, preserveSeated = false } = {}) {
  const entries = Object.entries(source.world.items)
  const oldFaces = fabContactFaces(previous)
  const showers = (keepPrevious ? [...entries, ...Object.entries(previous.world.items)] : entries)
    .filter(([, item]) => item.capabilities.includes('gown')).reverse()
  const reservedIds = new Set(showers.map(([id]) => id))
  const used = new Set<string>()
  const layoutItems = Object.fromEntries(entries.filter(([, i]) => !i.gateFor && !i.capabilities.includes('gown')))
  const walls = Object.fromEntries(Object.entries(source.world.walls).filter(([, w]) => !w.auto))
  let office = { ...source, world: { ...source.world, items: layoutItems, walls } }

  function keepsRoutes(candidate: Office, chamberOnly: Office) {
    if (preview) return true
    const priorDocks = new Set(disconnectedDocks(chamberOnly))
    if (disconnectedDocks(candidate).some(id => !priorDocks.has(id))) return false
    // During a multi-face repair another building can still be awaiting its passage.
    return !unreachableWorkSpot(candidate) || !!unreachableWorkSpot(chamberOnly)
  }

  function gateOptions(id?: string) {
    const layout = keepPrevious && id && previous.world.items[id] ? previous : source
    const shower = id ? layout.world.items[id] : undefined
    const gates = []
    if (shower) {
      for (const [key, item] of Object.entries(layout.world.items)) {
        if (item.gateFor !== id) continue
        const distance = Math.hypot(item.pose[0] - shower.pose[0], item.pose[2] - shower.pose[2])
        gates.push({ id: key, item, distance })
      }
    }
    return { preview: true, restoreOmitted: true, previous: gates }
  }

  function originalFab(id: string, item: Item) {
    return oldFaces.find(face => showerOnContact(previous, previous.world.items[id] ?? item, face))?.fab
  }

  function preferredPosition(id: string, item: Item): Point {
    const original = previous.world.items[id] ?? item
    const owner = originalFab(id, item)
    const before = owner && previous.world.rooms[owner], after = owner && source.world.rooms[owner]
    return before && after
      ? [original.pose[0] + after.bounds[0] - before.bounds[0], original.pose[2] + after.bounds[1] - before.bounds[1]]
      : [original.pose[0], original.pose[2]]
  }

  const faces = fabContactFaces(source)
  for (const face of faces) {
    const available = showers.filter(([id]) => !used.has(id) && !Object.hasOwn(layoutItems, id))
    let installed = false
    for (const [id, item] of available) {
      if (!fitsFace(source, item, face)) continue
      if (followFixtures) {
        const [x, z] = preferredPosition(id, item)
        if (x !== item.pose[0] || z !== item.pose[2]) continue
      }
      const bounds = source.world.rooms[item.room]?.bounds
      const shower = bounds && contains(bounds, item.pose[0], item.pose[2]) ? item : { ...item, room: face.room }
      const next = { ...office, world: { ...office.world, items: { ...office.world.items, [id]: shower } } }
      try { checkShower(next, id) } catch { continue }
      const result = repairShowerGates(next, [id], gateOptions(id))
      if (result.warnings.length || !hasGatePair(result.office, id, face) || !keepsRoutes(result.office, next)) continue
      office = result.office
      used.add(id)
      installed = true
      break
    }
    if (installed) continue
    const { fab } = face
    // Retain the identifier and gate labels when a building's previous passage needs a new position.
    const sameFab = available.find(([id, item]) => originalFab(id, item) === fab)
    // When another building in the group takes over the only office contact,
    // hand its wall the existing passage before creating an additional one.
    const distance = (entry: [string, Item]) => {
      const p = preferredPosition(...entry)
      return Math.hypot(p[face.axis] - face.boundary, p[face.along] - Math.max(face.min, Math.min(face.max, p[face.along])))
    }
    const replacement = sameFab ?? (followFixtures ? available.filter(([id, item]) =>
      !faces.some(edge => edge.fab === originalFab(id, item))).sort((a, b) => distance(a) - distance(b))[0] : undefined)
    const id = replacement?.[0]
    try {
      office = placeShower(office, replacement?.[1] ?? defaultShower, followFixtures && replacement ? preferredPosition(...replacement) : undefined, {
        ...gateOptions(id), contact: face, nearest: followFixtures, id, reservedIds, accept: keepsRoutes,
      }).office
      if (id) used.add(id)
    } catch {
      throw Error(source.world.rooms[fab].label + ' · 맞닿는 면에 에어샤워와 스피드게이트를 놓을 공간이 없습니다.')
    }
  }
  if (followFixtures) {
    // A face may have multiple user-installed showers; preserve every ID.
    for (const [id, shower] of showers) {
      if (used.has(id) || office.world.items[id]) continue
      const preferred = preferredPosition(id, shower)
      office = placeShower(office, shower, preferred, {
        ...gateOptions(id), nearest: true, id, reservedIds,
        accept: (candidate, chamber) => {
          const pair = Object.values(candidate.world.items).filter(i => i.gateFor === id)
          return pair.length === 2 && keepsRoutes(candidate, chamber)
        },
      }).office
      used.add(id)
    }
  }
  if (preserveSeated) {
    // Submitted layouts may contain several valid passages on a single face.
    // Keep those chambers; the legacy repair still removes a stale passage.
    for (const [id, shower] of showers) {
      if (office.world.items[id] || !faces.some(face => fitsFace(source, shower, face))) continue
      const next = { ...office, world: { ...office.world, items: { ...office.world.items, [id]: shower } } }
      try { checkShower(next, id) } catch { continue }
      const result = repairShowerGates(next, [id], gateOptions(id))
      if (!result.warnings.length && keepsRoutes(result.office, next)) office = result.office
    }
  }
  const removed = new Set(entries.filter(([id]) => !office.world.items[id]).map(([id]) => id))
  if (!removed.size) return office
  const resolve = (id: string) => removed.has(id) ? 'type:' + source.world.items[id].type : id
  const items = { ...office.world.items }
  for (const [id, item] of Object.entries(items)) {
    if (!item.processFrom || !removed.has(item.processFrom)) continue
    const next = { ...item }
    delete next.processFrom
    let predecessor: string | undefined = item.processFrom
    while (predecessor && removed.has(predecessor)) predecessor = source.world.items[predecessor].processFrom
    if (predecessor) next.processFrom = predecessor
    items[id] = next
  }
  const activities = Object.fromEntries(Object.entries(office.activities).map(([id, a]) => [id, {
    ...a, ...(a.main && { main: resolve(a.main) }), places: a.places.map(resolve),
    ...(a.indicators && { indicators: a.indicators.map(i => ({ ...i, at: resolve(i.at), targets: i.targets.map(resolve) })) }),
  }]))
  return { ...office, activities, world: { ...office.world, items } }
}

export function prepareFabSave(office: Office, previous: Office) {
  requireFabContact(office)
  if (!fabGeometryChanged(previous, office)) return office
  const repaired = repairFabAccess(office, previous, { preserveSeated: true })
  // Save-time window reconciliation needs the submitted panes to distinguish moves from deletions.
  return { ...repaired, world: { ...repaired.world, walls: office.world.walls } }
}
