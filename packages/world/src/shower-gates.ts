import { disconnectedDocks } from './oht.js'
import { unreachableWorkSpot } from './paths.js'
import { wallPieces } from './access.js'
import { contains, itemBounds, showerFootprint, transform, zoneOf } from './geometry.js'
import type { Bounds, GateSide, Item, Office, Point, Position } from './types.js'

const sides: GateSide[] = ['entry', 'exit']
const overlap = (a: Bounds, b: Bounds) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]
const sideLabel = (side: GateSide) => side === 'entry' ? '사무실 쪽' : '팹 쪽'
const round = (n: number) => Math.round(n * 1e5) / 1e5
const chamberBounds = (item: Item) => itemBounds({ ...item, footprint: showerFootprint })
const onFloor = (area: Bounds, box: Bounds) => contains(area, box[0], box[1]) && contains(area, box[2], box[3])

function obstructed(office: Office, box: Bounds, showerId: string) {
  return Object.entries(office.world.items).some(([id, i]) => {
    if (id === showerId) return false
    const body = i.capabilities.includes('gown') ? chamberBounds(i) : itemBounds(i)
    return overlap(box, body) || i.workSpots.some(s => {
      const [x, , z] = transform(s.offset, i.pose, i.scale)
      return contains(box, x, z)
    })
  }) || Object.values(office.world.walls).some(w => wallPieces(w).some(b => overlap(box, b)))
}

function gateAt(office: Office, showerId: string, side: GateSide, previousDistance?: number): Item | undefined {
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
    const room = Object.entries(office.world.rooms).find(([id, room]) =>
      !room.parent && zoneOf(office, id) === zone && onFloor(room.bounds, body) && onFloor(room.bounds, approach))
    if (!room || obstructed(office, body, showerId)) continue
    const lane = itemBounds({ ...gate, footprint: [-0.2, -separation, 0.2, 1.26] })
    if (obstructed(office, lane, showerId)) continue
    gate.room = room[0]
    return gate
  }
}

type GateOptions = {
  restoreOmitted?: boolean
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
      const gate = gateAt(office, id, side, previous?.distance)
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

function properFloor(office: Office, spot: Position, side: GateSide) {
  return Object.values(office.world.rooms).some(r =>
    !r.parent && (r.kind === 'cleanroom') === (side === 'exit') &&
    spot[0] > r.bounds[0] + 0.01 && spot[0] < r.bounds[2] - 0.01 &&
    spot[2] > r.bounds[1] + 0.01 && spot[2] < r.bounds[3] - 0.01)
}
export function checkShower(office: Office, id: string) {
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
  if (obstructed(office, body, id)) throw Error('에어샤워가 다른 설비나 벽과 겹칩니다.')
}

function* sharedEdges(office: Office) {
  const roots = Object.entries(office.world.rooms).filter(([, r]) => !r.parent)
  for (const [room, a] of roots.filter(([, r]) => r.kind !== 'cleanroom'))
    for (const [, b] of roots.filter(([, r]) => r.kind === 'cleanroom'))
      for (const axis of [0, 1]) {
        const along = 1 - axis
        const forward = Math.abs(a.bounds[axis + 2] - b.bounds[axis]) < 0.02
        if (!forward && Math.abs(a.bounds[axis] - b.bounds[axis + 2]) >= 0.02) continue
        const boundary = forward ? a.bounds[axis + 2] : a.bounds[axis]
        const min = Math.max(a.bounds[along], b.bounds[along])
        const max = Math.min(a.bounds[along + 2], b.bounds[along + 2])
        if (max > min) yield { room, axis, along, forward, boundary, min, max }
      }
}

/** Keep drag jitter perpendicular to the current shared edge from dislodging the doorway. */
export function snapShowerMove(office: Office, shower: Item, delta: Point) {
  for (const { axis, along, boundary, min, max } of sharedEdges(office)) {
    if (Math.abs(shower.pose[axis * 2] - boundary) > 0.02 || Math.abs(delta[axis]) > 0.75) continue
    const target = shower.pose[along * 2] + delta[along]
    if (target < min || target > max) continue
    delta[axis] = boundary - shower.pose[axis * 2]
  }
}

/** A shower spans two floor types. A drop picks the nearest available point on their shared edge. */
export function placeShower(office: Office, template: Item, preferred?: Point, options: { preview?: boolean } = {}) {
  const candidates: { room: string; pose: Item['pose']; distance: number }[] = []
  const pad = showerFootprint[3] * (template.scale?.[2] ?? 1) + 0.01
  const obstacles = [
    ...Object.values(office.world.walls).flatMap(wallPieces),
    ...Object.values(office.world.items).flatMap(i => [
      i.capabilities.includes('gown') ? chamberBounds(i) : itemBounds(i),
      ...i.workSpots.map(spot => {
        const [x, , z] = transform(spot.offset, i.pose, i.scale)
        return [x, z, x, z] as Bounds
      }),
    ]),
  ]
  for (const edge of sharedEdges(office)) {
    const { room, axis, along, forward, boundary } = edge
    const min = round(edge.min + pad), max = round(edge.max - pad)
    if (max < min) continue
    const target = Math.max(min, Math.min(max, preferred?.[along] ?? min))
    const positions = new Set([target, min, max])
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
      candidates.push({ room, pose: [x, 0, z, yaw], distance: preferred ? Math.hypot(x - preferred[0], z - preferred[1]) : v - min })
    }
  }
  let n = 1
  while (Object.hasOwn(office.world.items, 'airlock-' + n)) n++
  const id = 'airlock-' + n
  for (const { room, pose } of candidates.sort((a, b) => a.distance - b.distance)) {
    const item = { ...template, label: '에어샤워 ' + n, room, pose }
    delete item.omittedGateSides
    delete item.bay
    const next = { ...office, world: { ...office.world, items: { ...office.world.items, [id]: item } } }
    try { checkShower(next, id) } catch { continue }
    const result = repairShowerGates(next, [id], options)
    return { ...result, id }
  }
  throw Error('사무실과 팹 사이에 에어샤워를 놓을 빈 경계가 없습니다.')
}
