import { siteAccess } from './access.js'
import { transform, zoneOf } from './geometry.js'
import type { Item, Office, Pose, Position } from './types.js'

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

// All overlay anchors sit on furniture, a wall, or the entrance sign. They have no floor footprint.
export function themeAnchors(office: Office, theme: OfficeTheme): DecorAnchor[] {
  const result: DecorAnchor[] = []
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
    mount(character + (theme === 'winter' ? '-winter' : '-doll'), room, pose, offset, scale)
    if (theme === 'spring' || theme === 'summer' || theme === 'autumn') {
      const height = character === 'wren' ? 0.205 : 0.232
      mount(theme + '-pin', room, pose, [offset[0] + 0.049, offset[1] + height, offset[2] + 0.057], scale)
    }
  }
  const desks = items
    .filter(([, i]) => i.type === 'workstation' || i.type === 'desk')
    .sort((a, b) => Number(!!b[1].deskOwner) - Number(!!a[1].deskOwner))
  for (const [index, [, item]] of desks.slice(0, 4).entries()) {
    const h = item.type === 'desk' ? 1.028 : 0.856
    if (dolls && index < 3) doll(index, item.room, item.pose, [1.08, h, 0.36], item.scale)
    if (theme === 'summer' && index % 2 === 0) on('fan', item, [-0.68, h, -0.32])
    if (theme === 'spring' && index % 2 === 0) on('spring-leaves', item, [-0.69, h, -0.32])
  }
  const greenery = { spring: 'blossoms', summer: 'palm', autumn: 'maple' } as const
  if (theme === 'spring' || theme === 'summer' || theme === 'autumn') {
    for (const [, i] of items.filter(([, i]) => i.type === 'meetingTable').slice(0, 2))
      on(greenery[theme], i, [0.26, 0.881, -0.38])
  }
  const tables = items.filter(([, i]) => i.type === 'coffeeTable' && rooms[i.room]?.kind === 'lounge')
  for (const [index, [, i]] of tables.slice(0, 2).entries()) {
    if (theme === 'winter' && index === 0) on('tree', i, [0, 0.604, 0])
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
  if (theme !== 'winter') return result
  const entrance = siteAccess(office).entrance
  if (entrance) {
    const pose: Pose = [entrance.x, 0, entrance.z, (entrance.yaw * 180) / Math.PI]
    mount('wreath', entrance.room, pose, [1.92, 0.65, 0.96])
    mount('garland', entrance.room, pose, [-2.58, 2.14, -0.74])
    if (!tables.length) {
      mount('shelf', entrance.room, pose, [-3.54, 1.18, -0.6])
      mount('tree', entrance.room, pose, [-3.54, 1.25, -0.58], undefined, [0.5, 0.5, 0.5])
    }
  }
  for (const [, i] of items
    .filter(([, i]) => ['reception', 'acousticPartition'].includes(i.type))
    .slice(0, 2)) {
    on('garland', i, i.type === 'reception' ? [0, 1.09, 0.63] : [0, 1.61, 0.1])
  }
  for (const w of Object.values(walls)
    .filter((w) => w.kind === 'window' && zoneOf(office, w.room) === 'office')
    .filter((_, i) => i % 3 === 0)
    .slice(0, 5)) {
    const dx = w.to[0] - w.from[0],
      dz = w.to[1] - w.from[1],
      len = Math.hypot(dx, dz)
    if (len < 0.7) continue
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
  return result
}
