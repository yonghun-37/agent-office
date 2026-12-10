import { itemBounds, transform, zoneOf } from '../geometry.js'
import { registerBayLine } from '../lines.js'
import { resizeRoom } from '../decor.js'
import { optionalEquipmentTemplates } from '../equipment.js'
import { equipmentDock } from '../oht.js'
import { OHT_CLEARANCE } from '../rail-network.js'
import type { Bounds, Item, Office, Position } from '../types.js'
import { repairShowerGates } from '../shower-gates.js'
import { assertOffice } from '../validate.js'

import { bayPresets, type BayPresetId } from './catalog.js'
export { bayPresets, type BayPresetId } from './catalog.js'

// In metres. The margin accommodates the reflow oven’s side dock plus rail clearance.
const clearance = 0.5
const round = (v: number) => Math.round(v * 1e5) / 1e5
const overlap = (a: Bounds, b: Bounds) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]
const union = (a: Bounds, b: Bounds): Bounds => [
  Math.min(a[0], b[0]),
  Math.min(a[1], b[1]),
  Math.max(a[2], b[2]),
  Math.max(a[3], b[3]),
]
const area = (a: Bounds) => (a[2] - a[0]) * (a[3] - a[1])
const around = ([x, , z]: Position, pad: number): Bounds => [x - pad, z - pad, x + pad, z + pad]

function reserve(id: string, item: Item) {
  let bounds = itemBounds(item)
  for (const spot of item.workSpots)
    bounds = union(bounds, around(transform(spot.offset, item.pose, item.scale), clearance))
  const port = equipmentDock(id, item)
  if (port)
    bounds = union(union(bounds, around(port.position, OHT_CLEARANCE)), around(port.approach, OHT_CLEARANCE))
  return bounds
}

export function measureGrid(items: Item[], columns: number) {
  const cells = items.map((item, index) => {
    const row = Math.floor(index / columns)
    const column = row % 2 ? columns - 1 - (index % columns) : index % columns
    return { row, column, body: itemBounds(item), access: reserve(item.type, item) }
  })
  // Default pitch and margins are minimums. Include each custom cabinet, operator
  // and port in the envelope, and keep a traversable aisle between neighboring bodies.
  const up = (n: number) => Math.ceil(n * 1e5) / 1e5
  const margin = up(
    Math.max(4.25, ...cells.flatMap(({ access }) => [-access[0], -access[1], access[2], access[3]])),
  )
  const pitch = (axis: 0 | 1, slot: 'row' | 'column', minimum: number) => {
    let distance = minimum
    for (const a of cells)
      for (const b of cells) {
        if (b[slot] !== a[slot] + 1) continue
        distance = Math.max(
          distance,
          a.access[axis + 2] - b.access[axis],
          a.body[axis + 2] - b.body[axis] + 2 * OHT_CLEARANCE + 0.01,
        )
      }
    return up(distance)
  }
  return { cells, margin, columnPitch: pitch(0, 'column', 6.5), rowPitch: pitch(1, 'row', 6.75) }
}

function findPlacement(
  office: Office,
  room: string,
  target: string | undefined,
  width: number,
  depth: number,
  margin: number,
  first?: Item,
) {
  const { rooms, items, walls, bays } = office.world
  const floor = rooms[room].bounds
  const peers = Object.entries(bays)
    .filter(([id, b]) => id !== target && b.room === room)
    .map(([, b]) => b.bounds)
  const ancestors = new Set<string>()
  for (let id: string | undefined = room; id; id = rooms[id].parent) ancestors.add(id)
  const buildings = Object.entries(rooms)
    .filter(([id, r]) => !ancestors.has(id) && !r.parent)
    .map(([, r]) => r.bounds)
  const occupied: Bounds[] = [
    ...peers,
    ...Object.entries(rooms)
      .filter(([id, r]) => !ancestors.has(id) && r.parent)
      .map(([, r]) => r.bounds),
    ...Object.entries(items)
      .filter(([, i]) => !target || i.bay !== target)
      .map(([id, i]) => reserve(id, i)),
    ...Object.values(walls).map((w): Bounds => {
      const pad = (w.thickness ?? 0.12) / 2
      return [
        Math.min(w.from[0], w.to[0]) - pad,
        Math.min(w.from[1], w.to[1]) - pad,
        Math.max(w.from[0], w.to[0]) + pad,
        Math.max(w.from[1], w.to[1]) + pad,
      ]
    }),
  ]
  const anchor = target ? bays[target].bounds : floor
  // Between neighboring obstacle edges, sliding a rectangle towards the anchor
  // never requires a finer grid search. Include centered and flush alignments.
  function starts(axis: 0 | 1, length: number) {
    const centered = (anchor[axis] + anchor[axis + 2] - length) / 2
    const candidates = [
      centered,
      anchor[axis],
      anchor[axis + 2] - length,
      floor[axis],
      floor[axis + 2] - length,
    ]
    if (first) candidates.push(first.pose[axis * 2] - margin)
    for (const b of [...occupied, floor])
      candidates.push(b[axis + 2] + clearance, b[axis] - length - clearance)
    return [...new Set(candidates.map(round))].filter(
      (v) => !target || (v + length > anchor[axis] && v < anchor[axis + 2]),
    )
  }
  const xs = starts(0, width),
    zs = starts(1, depth)
  let best: Bounds | undefined
  let bestBayGrowth = Infinity,
    bestGrowth = Infinity,
    bestDistance = Infinity
  for (const x of xs)
    for (const z of zs) {
      const box: Bounds = [x, z, round(x + width), round(z + depth)]
      if (occupied.some((b) => overlap(b, box))) continue
      const marked = target ? union(anchor, box) : box
      if (target && peers.some((b) => overlap(b, marked) && !overlap(b, anchor))) continue
      const grown = union(floor, marked)
      if (buildings.some((b) => overlap(b, grown))) continue
      // Keep the bay adjacent to the current floor when an extension is needed.
      if (
        x > floor[2] + clearance ||
        box[2] < floor[0] - clearance ||
        z > floor[3] + clearance ||
        box[3] < floor[1] - clearance
      )
        continue
      const bayGrowth = target ? area(marked) - area(anchor) : 0
      if (first && !bayGrowth && x === round(first.pose[0] - margin) && z === round(first.pose[2] - margin))
        return box
      const growth = area(grown) - area(floor)
      const anchors = !target && peers.length ? peers : [anchor]
      const distance = Math.min(
        ...anchors.map((b) =>
          Math.hypot(x + width / 2 - (b[0] + b[2]) / 2, z + depth / 2 - (b[1] + b[3]) / 2),
        ),
      )
      if (
        bayGrowth < bestBayGrowth ||
        (bayGrowth === bestBayGrowth &&
          (growth < bestGrowth || (growth === bestGrowth && distance < bestDistance)))
      ) {
        bestBayGrowth = bayGrowth
        best = box
        bestGrowth = growth
        bestDistance = distance
      }
    }
  if (!best) throw Error('프리셋을 배치할 팹 공간이 부족합니다. 주변 설비와 바닥 경계를 확인하세요.')
  return best
}

function nextId(office: Office, prefix: string, reserved?: Map<string, Item>) {
  let n = 1
  while (
    reserved?.has(prefix + '-' + n) ||
    Object.values(office.world).some((group) => Object.hasOwn(group, prefix + '-' + n))
  )
    n++
  return prefix + '-' + n
}

function updateReferences(office: Office, removed: Map<string, Item>) {
  const selector = (s: string) => (removed.has(s) ? 'type:' + removed.get(s)!.type : s)
  for (const activity of Object.values(office.activities)) {
    if (activity.main) activity.main = selector(activity.main)
    activity.places = activity.places.map(selector)
    for (const link of activity.indicators ?? []) {
      link.at = selector(link.at)
      link.targets = link.targets.map(selector)
    }
  }
  for (const item of Object.values(office.world.items)) {
    while (item.processFrom && removed.has(item.processFrom)) {
      const predecessor = removed.get(item.processFrom)!.processFrom
      if (predecessor) item.processFrom = predecessor
      else delete item.processFrom
    }
  }
}

export function applyBayPreset(
  source: Office,
  presetId: BayPresetId,
  targetBayId?: string,
  defaults = source,
  preferredRoomId?: string,
): { office: Office; id: string } {
  const preset = bayPresets.find((p) => p.id === presetId)
  if (!preset) throw Error('프리셋 종류를 확인하세요.')
  const { rooms, bays } = source.world
  if (targetBayId !== undefined && !Object.hasOwn(bays, targetBayId)) throw Error('교체할 베이를 선택하세요.')
  let preferred =
    preferredRoomId &&
    (bays[preferredRoomId]?.room ?? source.world.items[preferredRoomId]?.room ?? preferredRoomId)
  while (preferred && rooms[preferred]?.parent) preferred = rooms[preferred].parent
  const room = targetBayId
    ? bays[targetBayId].room
    : preferred && rooms[preferred]?.kind === 'cleanroom'
      ? preferred
      : Object.keys(rooms).find((id) => rooms[id].kind === 'cleanroom')
  if (!room || !Object.hasOwn(rooms, room) || zoneOf(source, room) !== 'cleanroom')
    throw Error('팹 바닥을 선택하세요.')
  const types = preset.groups.flatMap((g) => g.types)
  const old = new Map(
    Object.entries(source.world.items).filter(([, item]) => targetBayId && item.bay === targetBayId),
  )
  if ([...old.values()].some((i) => i.deskOwner || i.capabilities.includes('gown')))
    throw Error('베이에 배정된 책상이나 에어샤워를 먼저 이동하세요.')
  const templates = new Map(Object.values(defaults.world.items).map((i) => [i.type, i]))
  const catalog = optionalEquipmentTemplates(room)
  const items = types.map((type) => {
    const template =
      templates.get(type) ?? [...old.values()].find((i) => i.type === type) ?? catalog.find((i) => i.type === type)
    if (!template) throw Error('프리셋 설비 목록을 불러오세요. ' + type)
    const item = structuredClone(template)
    item.pose = [0, 0, 0, 0]
    delete item.processFrom
    delete item.deskOwner
    return item
  })
  const { cells, margin, columnPitch, rowPitch } = measureGrid(items, preset.columns)
  const bounds = findPlacement(
    source,
    room,
    targetBayId,
    2 * margin + columnPitch * (preset.columns - 1),
    2 * margin + rowPitch * (Math.ceil(types.length / preset.columns) - 1),
    margin,
    [...old.values()].find((item) => item.type === types[0]),
  )
  const office = structuredClone(source)
  const id = targetBayId ?? nextId(office, 'bay-' + presetId)
  const ids = new Map<string, string>()
  for (const key of old.keys()) delete office.world.items[key]
  if (targetBayId) {
    const bay = office.world.bays[id]
    bay.bounds = union(bay.bounds, bounds)
    bay.tags = [
      ...new Set([...(bay.tags ?? []).filter((t) => !bayPresets.some((p) => p.id === t)), presetId]),
    ]
  } else {
    const names = new Set(Object.values(bays).map((b) => b.label))
    let label = preset.label
    for (let n = 2; names.has(label); n++) label = preset.label + ' ' + n
    office.world.bays[id] = { room, bounds, label, tags: [presetId] }
  }
  for (const [index, type] of types.entries()) {
    const previous = [...old].find(([, i]) => i.type === type)
    const item = items[index]
    const key = previous?.[0] ?? nextId(office, type, old)
    const { row, column } = cells[index]
    item.room = room
    item.bay = id
    item.pose = [
      round(bounds[0] + margin + column * columnPitch),
      0,
      round(bounds[1] + margin + row * rowPitch),
      0,
    ]
    if (previous) {
      item.tags = [...new Set([...item.tags, ...previous[1].tags])]
      old.delete(key)
    }
    if (preset.ordered && index) item.processFrom = ids.get(preset.predecessors?.[type] ?? types[index - 1])
    office.world.items[key] = item
    ids.set(type, key)
  }
  registerBayLine(office, id)
  updateReferences(office, old)
  const grown = union(rooms[room].bounds, bounds)
  const expanded = area(grown) > area(rooms[room].bounds) ? resizeRoom(office, room, grown) : office
  const next = repairShowerGates(expanded).office
  try {
    assertOffice(next)
  } catch (error) {
    throw Error('설비 배치 후 작업 동선과 OHT 연결을 확인하세요. ' + (error as Error).message)
  }
  return { office: next, id }
}
