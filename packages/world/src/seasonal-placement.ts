import { contains, local, subtractIntervals, zoneOf } from './geometry.js'
import { seasonalEntry } from './seasonal-items.js'
import type { Item, Office, Pose, Zone } from './types.js'

const surfaceHeights: Record<string, number> = { coffeeTable: .604, meetingTable: .881, workstation: .856, desk: 1.028 }

export function snapSeasonalItem(office: Office, item: Item, zone: Zone, alignWall: boolean) {
  const entry = seasonalEntry(item)
  if (!entry) return
  const { mount, footprint: bounds, lift } = entry
  const [x, , z] = item.pose
  const scale = item.scale ?? [1, 1, 1]
  if (mount !== 'wall') item.pose[1] = lift * scale[1]
  if (mount === 'table') {
    for (const support of Object.values(office.world.items)) {
      const height = surfaceHeights[support.type]
      if (!height || !support.footprint || zoneOf(office, support.room) !== zone) continue
      const [u, , v] = local([x, 0, z], support.pose, support.scale)
      if (!contains(support.footprint, u, v) || (support.type === 'coffeeTable' && Math.hypot(u, v) > .68)) continue
      item.pose[1] += support.pose[1] + height * (support.scale?.[1] ?? 1)
      return { support }
    }
  }
  if (mount !== 'wall') return
  if (!Object.entries(office.world.rooms).some(([id, room]) => zoneOf(office, id) === zone && contains(room.bounds, x, z)))
    throw Error('사무실 안에서 벽을 선택하세요.')
  let closest: Pose | undefined
  let mountingWall: Office['world']['walls'][string] | undefined
  let distance = Infinity
  const margin = Math.max(-bounds[0], bounds[2]) * scale[0] + .02
  for (const wall of Object.values(office.world.walls)) {
    if (wall.kind === 'low' || zoneOf(office, wall.room) !== zone) continue
    const [ax, az] = wall.from
    const dx = wall.to[0] - ax, dz = wall.to[1] - az, length = Math.hypot(dx, dz)
    if (!length) continue
    const ux = dx / length, uz = dz / length
    const along = (x - ax) * ux + (z - az) * uz
    const perpendicular = (x - ax) * -uz + (z - az) * ux
    const [w, n, e, s] = office.world.rooms[wall.room].bounds
    const inside = ((w + e) / 2 - ax) * -uz + ((n + s) / 2 - az) * ux
    const side = (Math.abs(perpendicular) < .001 ? inside : perpendicular) >= 0 ? 1 : -1
    const nx = -uz * side, nz = ux * side
    const facing = Math.atan2(nx, nz) * 180 / Math.PI
    const yaw = alignWall ? facing : item.pose[3]
    const angle = (yaw - facing) * Math.PI / 180
    const back = Math.min(...[bounds[0], bounds[2]].flatMap(u => [bounds[1], bounds[3]].map(v =>
      -u * scale[0] * Math.sin(angle) + v * scale[2] * Math.cos(angle))))
    const gap = (wall.thickness ?? .12) / 2 - back + .015
    for (const [lo, hi] of subtractIntervals([0, length], wall.openings.map(o => [o.at - o.width / 2, o.at + o.width / 2]))) {
      if (hi - lo < margin * 2) continue
      const t = Math.max(lo + margin, Math.min(hi - margin, along))
      const px = ax + t * ux + gap * nx, pz = az + t * uz + gap * nz
      const d = Math.hypot(x - px, z - pz)
      if (d >= distance) continue
      distance = d
      mountingWall = wall
      closest = [px, item.type === 'string-lights' ? 2.65 : item.type === 'garland' ? 2.25 : 1.65, pz, yaw]
    }
  }
  if (!closest) throw Error('장식을 걸 수 있는 벽면이 없습니다.')
  item.pose = closest
  return { wall: mountingWall }
}
