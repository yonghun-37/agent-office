import { contains, itemBounds, transform, zoneOf } from './geometry.js'
import type { Bounds, Item, Office, Point } from './types.js'

const precision = (n: number) => Math.round(n * 1e5) / 1e5
export const snap = (n: number, free: boolean) => (free ? precision(n) : Math.round(n * 4) / 4)
const overlap = (a: Bounds, b: Bounds) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]
const encloses = (outer: Bounds, inner: Bounds) =>
  contains(outer, inner[0], inner[1]) && contains(outer, inner[2], inner[3])
const fits = (a: Bounds, b: Bounds) => [a[0] - b[0], a[1] - b[1], b[2] - a[2], b[3] - a[3]]
const area = (b: Bounds) => (b[2] - b[0]) * (b[3] - b[1])
type SelectionEdit = { office: Office; ids: string[] }

export class LayoutHistory {
  private prior: Office[] = []
  private later: Office[] = []
  constructor(public current: Office) {}
  get canUndo() {
    return this.prior.length > 0
  }
  get canRedo() {
    return this.later.length > 0
  }
  apply(next: Office) {
    this.prior.push(this.current)
    this.later = []
    this.current = next
  }
  undo() {
    if (this.canUndo) {
      this.later.push(this.current)
      this.current = this.prior.pop()!
    }
  }
  redo() {
    if (this.canRedo) {
      this.prior.push(this.current)
      this.current = this.later.pop()!
    }
  }
}

function newId(items: Office['world']['items'], type: string) {
  let i = 1
  while (Object.hasOwn(items, type + '-' + i)) i++
  return type + '-' + i
}

function withItems(office: Office, items: Office['world']['items']): Office {
  return { ...office, world: { ...office.world, items } }
}

function checkPlacement(office: Office, item: Item, id: string, zone: 'cleanroom' | 'office') {
  const b = itemBounds(item),
    { items, rooms, walls, bays } = office.world
  const within = Object.entries(rooms)
    .filter(([key, r]) => zoneOf(office, key) === zone && encloses(r.bounds, b))
    .sort(([, a], [, c]) => area(a.bounds) - area(c.bounds))
  if (!within.length) throw Error((zone === 'cleanroom' ? '팹' : '사무실') + ' 바닥 안에 놓으세요.')
  item.room = within[0][0]
  for (const [otherId, other] of Object.entries(items)) {
    if (id === otherId) continue
    if (overlap(b, itemBounds(other))) throw Error(other.label + '와 겹칩니다.')
    if (
      other.workSpots.some((s) => {
        const p = transform(s.offset, other.pose, other.scale)
        return contains(b, p[0], p[2])
      })
    )
      throw Error(other.label + '의 작업 위치를 막습니다.')
  }
  for (const wall of Object.values(walls)) {
    // A prop may obstruct neither the wall nor its door clearance.
    const [x, z] = wall.from,
      [r, s] = wall.to
    const half = (wall.thickness ?? 0.12) / 2
    if (
      overlap(b, [Math.min(x, r) - half, Math.min(z, s) - half, Math.max(x, r) + half, Math.max(z, s) + half])
    ) {
      // Liang–Barsky segment clipping also handles diagonal hand-authored walls.
      let start = 0,
        end = 1
      for (const [p, delta, lo, hi] of [
        [x, r - x, b[0] - half, b[2] + half],
        [z, s - z, b[1] - half, b[3] + half],
      ]) {
        if (!delta) {
          if (p < lo || p > hi) end = -1
          continue
        }
        const a = (lo - p) / delta,
          c = (hi - p) / delta
        start = Math.max(start, Math.min(a, c))
        end = Math.min(end, Math.max(a, c))
      }
      if (start <= end) throw Error(rooms[wall.room].label + ' 벽 또는 출입구를 막습니다.')
    }
  }
  const bay = Object.entries(bays).find(
    ([, v]) => v.room === item.room && contains(v.bounds, item.pose[0], item.pose[2]),
  )
  if (bay) item.bay = bay[0]
  else delete item.bay
}

function catalogCopy(item: Item): Item {
  const copy: Item = { ...item, pose: [...item.pose] }
  delete copy.processFrom
  delete copy.deskOwner
  return copy
}
export function placeItems(
  office: Office,
  template: Item,
  x: number,
  z: number,
  free: boolean,
): SelectionEdit {
  const item = catalogCopy(template)
  const zone = zoneOf(office, template.room)
  const id = newId(office.world.items, item.type)
  item.pose = [snap(x, free), item.pose[1], snap(z, free), 0]
  const next = withItems(office, { ...office.world.items, [id]: item })
  checkPlacement(next, item, id, zone)
  return { office: next, ids: [id] }
}

function transformGroup(office: Office, ids: string[], change: (item: Item) => void) {
  const items = { ...office.world.items }
  for (const id of ids) {
    const old = items[id]
    if (old.capabilities.includes('gown')) throw Error('에어샤워는 사무실과 팹의 출입구에 고정됩니다.')
    const item = { ...old, pose: [...old.pose] as Item['pose'] }
    change(item)
    items[id] = item
  }
  const next = withItems(office, items)
  for (const id of ids) checkPlacement(next, items[id], id, zoneOf(office, items[id].room))
  return next
}
export function moveItems(office: Office, ids: string[], dx: number, dz: number, free: boolean) {
  const origin = office.world.items[ids[0]].pose
  const deltaX = snap(origin[0] + dx, free) - origin[0],
    deltaZ = snap(origin[2] + dz, free) - origin[2]
  return transformGroup(office, ids, (i) => {
    i.pose[0] = precision(i.pose[0] + deltaX)
    i.pose[2] = precision(i.pose[2] + deltaZ)
  })
}

export function rotateItems(office: Office, ids: string[], angle: number) {
  const x = ids.reduce((sum, id) => sum + office.world.items[id].pose[0], 0) / ids.length
  const z = ids.reduce((sum, id) => sum + office.world.items[id].pose[2], 0) / ids.length
  return transformGroup(office, ids, (i) => {
    const [nx, , nz] = transform([i.pose[0] - x, 0, i.pose[2] - z], [x, 0, z, angle])
    i.pose = [precision(nx), i.pose[1], precision(nz), precision((i.pose[3] + angle + 360) % 360)]
  })
}
export function duplicateItems(office: Office, ids: string[]): SelectionEdit {
  const items = { ...office.world.items }
  const copies = ids.map((id) => {
    const item = items[id]
    if (item.capabilities.includes('gown')) throw Error('에어샤워를 복제할 수 없습니다.')
    const key = newId(items, item.type)
    items[key] = catalogCopy(item)
    return key
  })
  const base = withItems(office, items)
  for (let ring = 1; ring <= 24; ring++)
    for (const [x, z] of [
      [ring, 0],
      [0, ring],
      [-ring, 0],
      [0, -ring],
      [ring, ring],
      [-ring, -ring],
      [ring, -ring],
      [-ring, ring],
    ]) {
      try {
        return { office: moveItems(base, copies, x, z, true), ids: copies }
      } catch {
        /* Try another nearby position with the group shape intact. */
      }
    }
  throw Error('복제한 항목을 놓을 빈 공간이 없습니다.')
}

export function removeItems(office: Office, ids: string[]) {
  const items = { ...office.world.items }
  for (const id of ids) {
    const item = items[id]
    if (item.deskOwner) throw Error(item.label + '의 책상 주인을 먼저 변경하세요.')
    if (item.capabilities.includes('gown')) throw Error('에어샤워는 출입 동선에 필요합니다.')
    for (const a of Object.values(office.activities)) {
      if (
        a.main === id ||
        a.places.includes(id) ||
        a.indicators?.some((i) => i.at === id || i.targets.includes(id))
      )
        throw Error(a.label + ' 활동에서 연결한 장소입니다.')
    }
    delete items[id]
  }
  // Splice the removed nodes out of the authored manufacturing sequence.
  for (const [id, item] of Object.entries(items)) {
    let parent = item.processFrom
    while (parent && ids.includes(parent)) parent = office.world.items[parent]?.processFrom
    if (parent !== item.processFrom) {
      items[id] = { ...item }
      if (parent) items[id].processFrom = parent
      else delete items[id].processFrom
    }
  }
  return withItems(office, items)
}

export function resizeRoom(office: Office, id: string, bounds: Bounds): Office {
  const { rooms, walls, items } = office.world,
    room = rooms[id],
    old = room.bounds
  if (bounds[2] - bounds[0] < 2.5 || bounds[3] - bounds[1] < 2.5)
    throw Error('너비와 깊이는 각각 2.5 m 이상이어야 합니다.')
  if (room.parent && !encloses(rooms[room.parent].bounds, bounds))
    throw Error('방이 상위 바닥 밖으로 나갑니다.')
  if (!room.parent) {
    for (const [otherId, r] of Object.entries(rooms))
      if (otherId !== id && !r.parent && overlap(r.bounds, bounds) && !overlap(r.bounds, old))
        throw Error(r.label + ' 바닥과 겹칩니다.')
  }
  const nextRooms = { ...rooms, [id]: { ...room, bounds } }
  // Child finishes along a perimeter follow that perimeter, keeping their inset.
  for (const [key, r] of Object.entries(rooms))
    if (r.parent === id) {
      const box = r.bounds.map((value, i) =>
        Math.abs(value - old[i]) < 0.5 ? precision(value + bounds[i] - old[i]) : value,
      ) as Bounds
      if (!encloses(bounds, box) || box[2] - box[0] < 2.5 || box[3] - box[1] < 2.5)
        throw Error(r.label + '이 바닥 밖으로 나갑니다.')
      nextRooms[key] = { ...r, bounds: box }
    }
  const nextWalls = { ...walls },
    nextItems = { ...items }
  for (const [key, w] of Object.entries(walls)) {
    if (rooms[w.room] === nextRooms[w.room]) continue
    const before = rooms[w.room].bounds,
      after = nextRooms[w.room].bounds
    const point = (p: Point): Point =>
      p.map((v, i) => {
        if (!rooms[w.room].parent) {
          for (const edge of [i, i + 2])
            if (Math.abs(v - before[edge]) <= 0.5) return precision(v + after[edge] - before[edge])
          return v
        }
        return precision(
          after[i] + ((v - before[i]) * (after[i + 2] - after[i])) / (before[i + 2] - before[i]),
        )
      }) as Point
    const from = point(w.from),
      to = point(w.to)
    const ratio =
      Math.hypot(to[0] - from[0], to[1] - from[1]) / Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1])
    nextWalls[key] = { ...w, from, to, openings: w.openings.map((o) => ({ ...o, at: o.at * ratio })) }
  }
  for (const [key, i] of Object.entries(items)) {
    if (rooms[i.room] === nextRooms[i.room]) continue
    const box = nextRooms[i.room].bounds
    if (!contains(box, i.pose[0], i.pose[2])) throw Error(i.label + '이 바닥 밖으로 나갑니다.')
    if (i.room === id && room.scaleTable && i.type === 'meetingTable') {
      const sx = (bounds[2] - bounds[0]) / (old[2] - old[0]),
        sz = (bounds[3] - bounds[1]) / (old[3] - old[1])
      const [a, b, c] = i.scale ?? [1, 1, 1]
      nextItems[key] = {
        ...i,
        scale: [a * sx, b, c * sz],
        pose: [
          bounds[0] + (i.pose[0] - old[0]) * sx,
          i.pose[1],
          bounds[1] + (i.pose[2] - old[1]) * sz,
          i.pose[3],
        ],
      }
    }
    // Honor any overhang already present in a hand-authored layout.
    const prior = fits(itemBounds(i), rooms[i.room].bounds),
      after = fits(itemBounds(nextItems[key]), box)
    if (after.some((v, j) => v < Math.min(0, prior[j]) - 0.001))
      throw Error(i.label + '이 바닥 밖으로 나갑니다.')
  }
  for (const bay of Object.values(office.world.bays))
    if (bay.room === id && !encloses(bounds, bay.bounds))
      throw Error(bay.label + ' 구역이 바닥 밖으로 나갑니다.')
  return { ...office, world: { ...office.world, rooms: nextRooms, walls: nextWalls, items: nextItems } }
}
