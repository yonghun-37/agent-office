import { siteAccess } from './access.js'
import { contains, itemBounds, transform, zoneOf } from './geometry.js'
import { deriveNavigation } from './paths.js'
import { seasonalModelScale } from './seasonal-items.js'
import type { Item, Office, Point, Pose, Position } from './types.js'

export type OfficeTheme = 'default' | 'spring' | 'summer' | 'autumn' | 'winter'
export const themeLabels = {
  default: '기본',
  spring: '봄',
  summer: '여름',
  autumn: '가을',
  winter: '겨울(크리스마스)',
  auto: '자동 (계절 따라)',
} as const

export function themeForMonth(month: number): OfficeTheme {
  if (month >= 3 && month <= 5) return 'spring'
  if (month >= 6 && month <= 8) return 'summer'
  if (month >= 9 && month <= 11) return 'autumn'
  return 'winter'
}

export interface DecorAnchor {
  asset: string
  room: string
  position: Position
  yaw: number
  scale: Position
}

type Walkways = Pick<ReturnType<typeof deriveNavigation>, 'nodes' | 'edges'>

function segmentDistance(x: number, z: number, ax: number, az: number, bx: number, bz: number) {
  const dx = bx - ax, dz = bz - az
  const length2 = dx * dx + dz * dz
  const t = length2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / length2)) : 0
  return Math.hypot(x - ax - t * dx, z - az - t * dz)
}

function floorTree(office: Office, entrance: ReturnType<typeof siteAccess>['entrance'], nav: Walkways) {
  const furniture = Object.values(office.world.items).map(itemBounds)
  const walls = Object.values(office.world.walls)
  const rooms = Object.entries(office.world.rooms).filter(([id, room]) =>
    room.kind === 'lounge' && zoneOf(office, id) === 'office')
  if (entrance) rooms.push([entrance.room, office.world.rooms[entrance.room]])
  let fallback: DecorAnchor | undefined
  for (const [id, room] of rooms) {
    const [west, north, east, south] = room.bounds
    const lobby = id === entrance?.room
    const sideEntrance = lobby && Math.abs(Math.sin(entrance.yaw)) > 0.5
    const insetX = lobby ? (sideEntrance ? 0.6 : 1) : 0.82
    const insetZ = lobby ? (sideEntrance ? 1 : 0.6) : 0.82
    if (east - west < 2 * insetX || south - north < 2 * insetZ) continue
    // Test the larger skirt farther from both walls before trying the original positions.
    const bigInset = 1.18
    const largeCorners: Point[] = east - west >= 2 * bigInset && south - north >= 2 * bigInset ? [
      [west + bigInset, north + bigInset], [east - bigInset, north + bigInset],
      [west + bigInset, south - bigInset], [east - bigInset, south - bigInset],
    ] : []
    const corners: Point[] = [
      [west + insetX, north + insetZ], [east - insetX, north + insetZ],
      [west + insetX, south - insetZ], [east - insetX, south - insetZ],
    ]
    if (lobby) corners.sort(([x, z], [u, v]) =>
      Math.hypot(x - entrance.x, z - entrance.z) - Math.hypot(u - entrance.x, v - entrance.z))
    for (const corner of [...largeCorners, ...corners]) {
      const [x, z] = corner
      const large = largeCorners.includes(corner)
      if (large && lobby && Math.hypot(x - entrance.x, z - entrance.z) > 4) continue
      // Scale the 1.5 m original against the 2.69-unit standing viewer avatar.
      // A tight lobby can still accommodate the original at its authored size.
      for (const scale of large ? [1] : [1.46, 1]) {
        const radius = large ? 1.04 : 0.52 * scale
        if (Math.min(x - west, east - x, z - north, south - z) < radius) continue
        if (furniture.some(([l, n, r, s]) => contains([l-radius, n-radius, r+radius, s+radius], x, z))) continue
        if (walls.some(w => segmentDistance(x, z, ...w.from, ...w.to) < radius + (w.thickness ?? 0.12) / 2)) continue
        if (nav.edges.some(([a, b]) => {
          const p = nav.nodes[a], q = nav.nodes[b]
          return segmentDistance(x, z, p[0], p[2], q[0], q[2]) <= radius + 0.18
        })) continue
        const anchor: DecorAnchor = {
          asset: large ? 'big-tree' : 'tree', room: id, position: [x, 0, z],
          yaw: z < (north + south) / 2 ? 0 : 180, scale: [scale, scale, scale],
        }
        if (large) return anchor
        if (!fallback || scale > fallback.scale[0]) fallback = anchor
      }
    }
  }
  return fallback
}

export function themeAnchors(office: Office, theme: OfficeTheme, nav?: Walkways): DecorAnchor[] {
  if (office.display.autoDecor === false) return []
  const placed = new Set(Object.values(office.world.items).map(item => item.room + ':' + item.asset))
  const result: DecorAnchor[] = []
  const available = () => result.filter(a => !placed.has(a.room + ':/assets/seasons/' + a.asset + '.glb'))
  const items = Object.entries(office.world.items)
    .filter(([, i]) => zoneOf(office, i.room) === 'office')
    .sort(([a], [b]) => a.localeCompare(b))
  const { rooms, walls } = office.world
  function mount(
    asset: string,
    room: string,
    pose: Pose,
    offset: Position,
    scale: Position = [1, 1, 1],
    modelScale = scale,
  ) {
    result.push({ asset, room, position: transform(offset, pose, scale), yaw: pose[3], scale: modelScale })
  }
  const on = (asset: string, item: Item, offset: Position) =>
    mount(asset, item.room, item.pose, offset, item.scale)
  const dolls = office.display.mascotDolls ?? true
  function doll(index: number, room: string, pose: Pose, offset: Position, scale?: Position) {
    const character = ['query-launcher', 'wren'][index % 2]
    const asset = character + (theme === 'winter' ? '-winter' : '-doll')
    mount(asset, room, pose, offset, scale, seasonalModelScale('/assets/seasons/' + asset + '.glb', scale))
  }
  const desks = items
    .filter(([, i]) => i.type === 'workstation' || i.type === 'desk')
    .sort((a, b) => Number(!!b[1].deskOwner) - Number(!!a[1].deskOwner))
  for (const [index, [, item]] of desks.entries()) {
    const h = item.type === 'desk' ? 1.028 : 0.856
    if (dolls && index < 3) {
      const x = item.type === 'desk' ? 0.96 : 1.05
      doll(index, item.room, item.pose, [x, h, 0.36], item.scale)
    }
    if (theme !== 'default') {
      const asset = { spring: 'spring-leaves', summer: index % 2 ? 'iced-cups' : 'fan',
        autumn: 'harvest-bowl', winter: 'winter-sprig' }[theme]
      // Back left, between the stationery and rear rail. Keep the full canopy on the top.
      const [sx, sy, sz] = item.scale ?? [1, 1, 1]
      mount(asset, item.room, item.pose, [-.96, h, -.32], item.scale, [sx * .75, sy * .75, sz * .75])
    }
  }
  if (theme !== 'default') {
    const greenery = { spring: 'blossoms', summer: 'palm', autumn: 'maple', winter: 'winter-sprig' }[theme]
    for (const [, i] of items.filter(([, i]) => i.type === 'meetingTable'))
      on(greenery, i, [0.30, 0.881, -0.42])
    for (const [room, entry] of Object.entries(rooms)) {
      if (entry.kind !== 'lounge' || zoneOf(office, room) !== 'office') continue
      const [l, n, r, s] = entry.bounds
      const size = Math.min(1.4, (r - l) * .82 / 6, (s - n) * .82 / 4)
      const floor = entry.parent ? .025 : -.005
      result.push({ asset: theme + '-rug', room, yaw: 0,
        position: [(l + r) / 2, floor, (n + s) / 2], scale: [size, 1, size] })
    }
  }
  const tables = items.filter(([, i]) => i.type === 'coffeeTable' && rooms[i.room]?.kind === 'lounge')
  for (const [, i] of tables) {
    if (theme === 'spring') on('blossoms', i, [0, 0.604, 0])
    if (theme === 'summer') on('iced-cups', i, [0, 0.604, 0])
    if (theme === 'autumn') {
      on('runner', i, [0, 0.602, 0])
      on('harvest-bowl', i, [0, 0.614, 0])
    }
  }
  // Choose a solid stretch of a lounge wall and face the shelf into the room.
  const loungeWalls = Object.values(walls).filter(
    (w) => w.kind !== 'low' && rooms[w.room]?.kind === 'lounge' && zoneOf(office, w.room) === 'office',
  )
  if (dolls)
    for (const wall of loungeWalls) {
      const [x, z] = wall.from,
        dx = wall.to[0] - x,
        dz = wall.to[1] - z,
        length = Math.hypot(dx, dz)
      const along = [0.25, 0.75, 0.5]
        .map((t) => t * length)
        .find(
          (t) =>
            t > 0.65 &&
            t < length - 0.65 &&
            wall.openings.every((o) => Math.abs(t - o.at) > o.width / 2 + 0.65),
        )
      if (along === undefined) continue
      const [l, n, r, s] = rooms[wall.room].bounds
      const px = x + (dx * along) / length,
        pz = z + (dz * along) / length
      const side = ((l + r) / 2 - px) * -dz + ((n + s) / 2 - pz) * dx >= 0 ? 1 : -1
      const yaw = (Math.atan2(-dz * side, dx * side) * 180) / Math.PI
      const pose: Pose = [px, 1.86, pz, yaw]
      mount('shelf', wall.room, pose, [0, 0, 0.135], undefined, [1, 1, 0.6])
      for (const [i, offset] of [-0.23, 0.23].entries()) doll(i, wall.room, pose, [offset, 0.068, 0.135])
      break
    }
  if (theme !== 'winter') return available()
  const entrance = siteAccess(office).entrance
  const tree = floorTree(office, entrance, nav ?? deriveNavigation(office))
  if (tree) result.push(tree)
  if (entrance) {
    const pose: Pose = [entrance.x, 0, entrance.z, (entrance.yaw * 180) / Math.PI]
    mount('wreath', entrance.room, pose, [1.92, 0.65, 0.96])
    mount('garland', entrance.room, pose, [-2.58, 2.14, -0.74])
  }
  const litWindows = Object.values(walls)
    .filter((w) => w.kind === 'window' && zoneOf(office, w.room) === 'office')
    .filter(w => Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]) >= 0.7)
  const count = Math.min(6, litWindows.length)
  for (let i = 0; i < count; i++) {
    const w = litWindows[Math.floor((i + .5) * litWindows.length / count)]
    const dx = w.to[0] - w.from[0],
      dz = w.to[1] - w.from[1],
      len = Math.hypot(dx, dz)
    const pose: Pose = [
      (w.from[0] + w.to[0]) / 2,
      2.79,
      (w.from[1] + w.to[1]) / 2,
      (Math.atan2(-dz, dx) * 180) / Math.PI,
    ]
    const [l, n, r, s] = rooms[w.room].bounds
    const inward = ((l + r) / 2 - pose[0]) * -dz + ((n + s) / 2 - pose[2]) * dx >= 0 ? 1 : -1
    mount('string-lights', w.room, pose, [0, 0, inward * 0.16], [Math.min(1, len / 2.1), 1, 1])
  }
  return available()
}
