import catalog from '../data/catalog-office.json' with { type: 'json' }
import { itemBounds, showerFootprint, transform } from './geometry.js'
import type { Bounds, Item, Office, OfficePart, Room } from './types.js'

const furniture = catalog.world.items as unknown as Record<string, Item>
const rowPitch = 3.3
const firstRow = 5.55
const sideOffset = 0.84
export const podWidth = 9

export function isAgentDesk(item: Item) {
  return (item.type === 'workstation' || item.type === 'desk') && item.capabilities.includes('seat')
}

export function isPodPartition(id: string, item: Item) {
  const prefix = 'pod-' + item.room + '-'
  return id.startsWith(prefix) && /^(?:front|(?:center|between)-\d+)(?:~\d+)?$/.test(id.slice(prefix.length)) &&
    item.tags.some(tag => tag === 'pod-front' || tag === 'pod-center' || tag === 'pod-between')
}

// Decorator history keeps whole office snapshots, including a pod's automatic/custom state.
export function markPodCustom(office: Office, roomIds: Iterable<string>) {
  const rooms = { ...office.world.rooms }
  let changed = false
  for (const id of roomIds) {
    const room = rooms[id]
    if (!room || room.kind !== 'work' || room.podSeats === 'custom') continue
    rooms[id] = { ...room, podSeats: 'custom' }
    changed = true
  }
  return changed ? { ...office, world: { ...office.world, rooms } } : office
}

export function podDepth(seats: number) {
  const rows = Math.ceil((seats - 1) / 2)
  // The table is 2.5 m wide. Leave at least 1.2 m around the last row.
  return Math.max(10, firstRow + (rows - 1) * rowPitch + 2.6)
}

function seatPose(bounds: Bounds, slot: number): Item['pose'] {
  const x = (bounds[0] + bounds[2]) / 2
  if (!slot) return [x, 0, bounds[1] + 2.8, 180]
  const side = slot % 2 ? -1 : 1
  return [x + side * sideOffset, 0, bounds[1] + (firstRow + Math.floor((slot - 1) / 2) * rowPitch), side * 90]
}

// Additional chairs in a custom pod face inward at the same pitch. Try the
// next slot first, then free positions in the area if the furniture was moved.
export function* customSeatPoses(room: Room, existing: number) {
  const [, n, , s] = room.bounds
  const rows = Math.max(0, Math.floor((s - n - firstRow - 2.45) / rowPitch + 1e-6) + 1)
  const slots = 1 + 2 * rows
  for (let index = 0; index < slots; index++) yield seatPose(room.bounds, (existing + index) % slots)
}

// User-supplied item IDs may already use a generated slot name in another room.
function slotId(items: Office['world']['items'], room: string, slot: string) {
  const base = 'pod-' + room + '-' + slot
  let id = base
  for (let suffix = 2; items[id] && items[id].room !== room; suffix++) id = base + '~' + suffix
  return id
}

export function podHead(office: Office, room: string) {
  return office.world.items[slotId(office.world.items, room, 'seat-0')]?.deskOwner
}

export function podItems(worldItems: Office['world']['items'], room: string, bounds: Bounds, count: number) {
  const x = (bounds[0] + bounds[2]) / 2
  // Two adjacent rooms can share the depth required by the larger team.
  const north = bounds[1] + Math.max(0, (bounds[3] - bounds[1] - podDepth(count)) / 2)
  const footprint: Bounds = [bounds[0], north, bounds[2], bounds[3]]
  const items: Record<string, Item> = {}
  const id = (suffix: string) => slotId(worldItems, room, suffix)
  function desk(slot: number) {
    const item = structuredClone(furniture['desk-query'])
    item.room = room
    item.pose = seatPose(footprint, slot)
    item.workSpots = [{ id: 'operator', use: 'work', offset: [0, 0, 0.96], yawDeg: 180 }]
    item.footprint = [-1.25, -0.565, 1.25, 0.565]
    items[id('seat-' + slot)] = item
  }
  function screen(slot: string, z: number, yaw: number, tag: string) {
    const item = structuredClone(furniture['work-desk-screen'])
    item.room = room
    item.pose = [x, 0, north + z, yaw]
    item.tags.push(tag)
    if (yaw === 0) item.scale = [1.47, 1, 1]
    items[id(slot)] = item
  }
  if (count) desk(0)
  if (count > 1) screen('front', 3.75, 0, 'pod-front')
  for (let slot = 1; slot < count; slot++) {
    const row = Math.floor((slot - 1) / 2), z = firstRow + row * rowPitch
    if (slot % 2) {
      if (row) screen('between-' + row, z - rowPitch / 2, 0, 'pod-between')
      screen('center-' + row, z, 90, 'pod-center')
    }
    desk(slot)
  }
  return items
}

export function staffedPodItems(office: Office, part: OfficePart, bounds: Bounds, priorHead = podHead(office, part.areaId)) {
  const items = podItems(office.world.items, part.areaId, bounds, part.memberIds.length)
  const head = part.leadAgent ?? priorHead
  const desks = Object.entries(items).filter(([, item]) => isAgentDesk(item))
  const assigned = desks.map(([id]) => office.world.items[id]?.deskOwner)
  const keepAssignments = (!head || assigned[0] === head) && new Set(assigned).size === assigned.length &&
    assigned.every(owner => owner !== undefined && part.memberIds.includes(owner))
  const owners = keepAssignments ? assigned as string[] : [...part.memberIds]
  const lead = head ? owners.indexOf(head) : -1
  if (lead > 0) [owners[0], owners[lead]] = [owners[lead], owners[0]]
  for (const [slot, [, item]] of desks.entries()) {
    const owner = owners[slot]
    item.deskOwner = owner
    item.label = (office.avatars[owner]?.displayName ?? owner.slice('agent/'.length)) + ' 책상'
  }
  return items
}

export function furnishPod(office: Office, part: OfficePart, priorHead = podHead(office, part.areaId)) {
  const room = office.world.rooms[part.areaId]
  Object.assign(office.world.items, staffedPodItems(office, part, room.bounds, priorHead))
  room.podSeats = part.memberIds.length
}

export function sameFurniture(item: Item, expected: Item) {
  // Labels and owners follow native-agent renames. All geometry, style and tags are authored data.
  return Object.keys({ ...item, ...expected }).every(key => {
    const field = key as keyof Item
    // Translating a pod and deriving its seats again can group additions differently.
    if (field === 'pose') return item.pose.every((value, axis) => Math.abs(value - expected.pose[axis]) < 1e-8)
    return field === 'deskOwner' || field === 'label' || JSON.stringify(item[field]) === JSON.stringify(expected[field])
  })
}

export function unchangedPod(office: Office, roomId: string, items: [string, Item][]) {
  const room = office.world.rooms[roomId]
  if (typeof room.podSeats !== 'number' || room.podSeats > items.length) return false
  const expected = podItems(office.world.items, roomId, room.bounds, room.podSeats)
  const desks = items.filter(([, item]) => isAgentDesk(item))
  return desks.length === room.podSeats &&
    desks.every(([key, item]) => Object.hasOwn(expected, key) && sameFurniture(item, expected[key]))
}

const overlaps = (a: Bounds, b: Bounds) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]

// Side-by-side automatic rooms share their front and back edges. Grow in place,
// or choose the nearest free span across their columns if either end is blocked.
export function podRowBounds(office: Office, parts: OfficePart[]) {
  const rooms = office.world.rooms
  const first = rooms[parts[0].areaId], [, n, , s] = first.bounds
  const depth = Math.max(...parts.map(p => podDepth(p.memberIds.length)))
  const leftmost = Math.min(...parts.map(p => rooms[p.areaId].bounds[0]))
  const columns = parts.map(p => {
    const room = rooms[p.areaId]
    const [l, , r] = room.bounds
    if (typeof room.podSeats === 'number' && r - l >= podWidth) return [l, r]
    // Older wizard rooms were 14 m across. Keep their inner edges along the
    // shared aisle when narrowing a pair, retaining its original width.
    const left = parts.length === 1 ? (l + r - podWidth) / 2 : l === leftmost ? r - podWidth : l
    return [left, left + podWidth]
  })
  const ids = new Set(parts.map(p => p.areaId))
  const obstacles = [
    ...Object.entries(rooms).filter(([id, r]) => !ids.has(id) && r.parent === first.parent).map(([, r]) => r.bounds),
    ...Object.values(office.world.items).filter(i => i.room === first.parent).flatMap(item => [
      itemBounds(item.capabilities.includes('gown') ? { ...item, footprint: showerFootprint } : item),
      ...item.workSpots.map(spot => {
        const [x, , z] = transform(spot.offset, item.pose, item.scale)
        return [x - 0.4, z - 0.4, x + 0.4, z + 0.4] as Bounds
      }),
    ]),
    ...Object.values(office.world.bays).filter(b => b.room === first.parent).map(b => b.bounds),
  ].filter(b => columns.some(([l, r]) => b[0] < r && b[2] > l))
  const proposals = [n, s - depth, ...obstacles.flatMap(b => [b[1] - 1.2 - depth, b[3] + 1.2])]
  const root = first.parent && rooms[first.parent]
  const otherFloors = Object.entries(rooms).filter(([id, r]) => !r.parent && id !== first.parent && !ids.has(id))
  for (const top of proposals.sort((a, b) => Math.abs(a - n) - Math.abs(b - n))) {
    const bottom = top + depth
    if (obstacles.some(b => top < b[3] && bottom > b[1])) continue
    const bounds = columns.map(([l, r]): Bounds => [l, top, r, bottom])
    if (bounds.some(b => otherFloors.some(([, floor]) => overlaps(floor.bounds, root ?
      [Math.min(root.bounds[0], b[0]), Math.min(root.bounds[1], top), Math.max(root.bounds[2], b[2]), Math.max(root.bounds[3], bottom)] : b)))) continue
    return bounds
  }
}
