import type { OhtNetwork } from '@agent-office/world/scene'
import type { Position } from './types.js'

export interface OhtPose {
  x: number
  z: number
  yaw: number
  hoist: number
  port?: string
  carrierPort: string
  attached: boolean
}

function distance(a: Position, b: Position) {
  return Math.hypot(b[0] - a[0], b[2] - a[2])
}

/** Shortest bidirectional rail path, including the source and destination docks. */
export function ohtRoute(network: OhtNetwork, from: string, to: string): Position[] {
  const { nodes, edges } = network
  const start = nodes.findIndex((n) => n.port === from)
  const end = nodes.findIndex((n) => n.port === to)
  if (start < 0 || end < 0) return []

  const neighbors = nodes.map(() => [] as number[])
  for (const [a, b] of edges) {
    neighbors[a].push(b)
    neighbors[b].push(a)
  }
  const costs = nodes.map(() => Infinity)
  const previous = nodes.map(() => -1)
  const open = new Set([start])
  costs[start] = 0
  while (open.size) {
    let current = -1
    for (const node of open) {
      if (current < 0 || costs[node] < costs[current]) current = node
    }
    if (current === end) {
      const path: Position[] = []
      for (let n = end; n >= 0; n = previous[n]) path.push(nodes[n].position)
      return path.reverse()
    }
    open.delete(current)
    for (const next of neighbors[current]) {
      const cost = costs[current] + distance(nodes[current].position, nodes[next].position)
      if (cost >= costs[next]) continue
      costs[next] = cost
      previous[next] = current
      open.add(next)
    }
  }
  return []
}

const speed = 5
const stroke = 0.5
const parked = 0.35
const contact = 0.15

interface Segment {
  begin: number
  end: number
  from: Position
  to: Position
  yaw: number
  port?: string
  carrierPort: string
  attached: boolean
  hoistFrom: number
  hoistTo: number
}

// A depth-first round trip traverses each link of the port tree in both directions.
function portTour(network: OhtNetwork) {
  const neighbors = new Map<string, string[]>()
  for (const [a, b] of network.links) {
    if (!neighbors.has(a)) neighbors.set(a, [])
    if (!neighbors.has(b)) neighbors.set(b, [])
    neighbors.get(a)!.push(b)
    neighbors.get(b)!.push(a)
  }
  const tour: string[] = []
  const visited = new Set<string>()
  function visit(port: string) {
    visited.add(port)
    for (const next of neighbors.get(port)!.sort()) {
      if (visited.has(next)) continue
      tour.push(port)
      visit(next)
      tour.push(next)
    }
  }
  const first = [...neighbors.keys()].sort()[0]
  if (first) visit(first)
  return tour
}

function itinerary(network: OhtNetwork, tour: string[]) {
  const paths = tour.map((id, i) => ohtRoute(network, id, tour[(i + 1) % tour.length]))
  return paths.map((path, i) => {
    const start = tour[i],
      target = tour[(i + 1) % tour.length]
    const incoming = paths[(i + paths.length - 1) % paths.length]
    const last = incoming.at(-1)!,
      before = incoming.at(-2) ?? last
    let yaw = Math.atan2(last[0] - before[0], last[2] - before[2])
    let time = 0
    const segments: Segment[] = []
    function add(
      duration: number,
      from: Position,
      to: Position,
      carrierPort: string,
      attached: boolean,
      hoistFrom = 0,
      hoistTo = 0,
      port?: string,
    ) {
      segments.push({
        begin: time,
        end: time + duration,
        from,
        to,
        yaw,
        port,
        carrierPort,
        attached,
        hoistFrom,
        hoistTo,
      })
      time += duration
    }
    const dock = path[0]
    add(parked, dock, dock, start, false, 0, 0, start)
    add(stroke, dock, dock, target, false, 0, 1, start)
    add(contact, dock, dock, target, true, 1, 1, start)
    add(stroke, dock, dock, target, true, 1, 0, start)
    for (let j = 1; j < path.length; j++) {
      const from = path[j - 1],
        to = path[j]
      const length = distance(from, to)
      if (length === 0) continue
      yaw = Math.atan2(to[0] - from[0], to[2] - from[2])
      add(length / speed, from, to, target, true)
    }
    const end = path.at(-1)!
    add(stroke, end, end, target, true, 0, 1, target)
    add(contact, end, end, target, false, 1, 1, target)
    add(stroke, end, end, target, false, 1, 0, target)
    add(parked, end, end, target, false, 0, 0, target)
    return segments
  })
}

function poseAt(segments: Segment[], time: number): OhtPose {
  let lo = 0,
    hi = segments.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (segments[mid].end <= time) lo = mid + 1
    else hi = mid
  }
  const { begin, end, from, to, yaw, port, attached, carrierPort, hoistFrom, hoistTo } = segments[lo]
  const t = Math.max(0, Math.min(1, (time - begin) / (end - begin)))
  return {
    x: from[0] + (to[0] - from[0]) * t,
    z: from[2] + (to[2] - from[2]) * t,
    yaw,
    port,
    attached,
    carrierPort,
    hoist: hoistFrom + (hoistTo - hoistFrom) * t,
  }
}

interface Departure {
  leg: Segment[]
  delay: number
}

interface Stage {
  departures: Departure[]
  duration: number
}

function makeStage(a: Segment[], b?: Segment[], firstDelay = 0, secondDelay = 0): Stage {
  const departures = [{ leg: a, delay: firstDelay }]
  if (b) departures.push({ leg: b, delay: secondDelay })
  return { departures, duration: Math.max(...departures.map((d) => d.delay + d.leg.at(-1)!.end)) }
}

function clear(stage: Stage, spacing: number) {
  const [a, b] = stage.departures
  const boundaries = new Set([stage.duration])
  for (const { leg, delay } of stage.departures) {
    boundaries.add(delay)
    for (const segment of leg) boundaries.add(delay + segment.end)
  }
  // Between consecutive corners or stops, relative position follows a
  // straight segment. Its nearest point to the origin is the closest pass.
  let lastX = a.leg[0].from[0] - b.leg[0].from[0]
  let lastZ = a.leg[0].from[2] - b.leg[0].from[2]
  for (const t of [...boundaries].sort((x, y) => x - y)) {
    const p = poseAt(a.leg, t - a.delay),
      q = poseAt(b.leg, t - b.delay)
    const x = p.x - q.x,
      z = p.z - q.z
    const dx = x - lastX,
      dz = z - lastZ
    const lengthSquared = dx * dx + dz * dz
    const fraction = lengthSquared ? Math.max(0, Math.min(1, -(lastX * dx + lastZ * dz) / lengthSquared)) : 0
    if (Math.hypot(lastX + fraction * dx, lastZ + fraction * dz) < spacing) return false
    lastX = x
    lastZ = z
  }
  return true
}

// Each stage starts and ends with the lot parked. Waiting before or after a
// shorter transfer therefore has the same pose as the adjacent stage.
function pairedSchedule(left: Segment[][], right: Segment[][], spacing: number) {
  const count = Math.max(left.length, right.length)
  const half = Math.floor(right.length / 2)
  for (let gap = half; gap < right.length + half; gap++) {
    const stages: Stage[] = []
    const offset = [...right.slice(gap % right.length), ...right.slice(0, gap % right.length)]
    // The shorter circuit waits at its last dock until the longer one ends.
    const hold = (tour: Segment[][]) => [{ ...tour.at(-1)!.at(-1)!, begin: 0, end: parked }]
    const idleLeft = hold(left),
      idleRight = hold(offset)
    for (let i = 0; i < count; i++) {
      const legA = left[i] ?? idleLeft,
        legB = offset[i] ?? idleRight
      const stage = [
        makeStage(legA, legB),
        makeStage(legA, legB, 0, legA.at(-1)!.end),
        makeStage(legA, legB, legB.at(-1)!.end),
      ].find((option) => clear(option, spacing))
      if (!stage) break
      stages.push(stage)
    }
    if (stages.length === count) return stages
  }
}

// Try a shared tour first. On a narrow tree carts cannot pass one another,
// so try two circuits that meet at a branch dock and together cover all links.
function timetable(network: OhtNetwork, spacing: number) {
  const tour = portTour(network)
  if (!tour.length) return []
  const legs = itinerary(network, tour)
  const shared = pairedSchedule(legs, legs, spacing)
  if (shared) return shared
  for (let length = Math.floor(tour.length / 2); length >= 2; length--) {
    for (let start = 0; start < tour.length; start++) {
      if (tour[start] !== tour[(start + length) % tour.length]) continue
      const rotated = [...tour.slice(start), ...tour.slice(0, start)]
      const a = itinerary(network, rotated.slice(0, length))
      const b = itinerary(network, rotated.slice(length))
      const split = pairedSchedule(a, b, spacing)
      if (split) return split
    }
  }
  return legs.map((leg) => makeStage(leg))
}

export class OhtFleet {
  private readonly stages: Stage[]
  private readonly period: number
  private elapsed = 0
  readonly poses: OhtPose[]

  constructor(network: OhtNetwork, spacing = 2.2) {
    this.stages = timetable(network, spacing)
    this.period = this.stages.reduce((total, stage) => total + stage.duration, 0)
    this.poses = this.stages[0]?.departures.map((d) => poseAt(d.leg, 0)) ?? []
  }

  update(dt: number, reduced: boolean) {
    if (!this.period) return
    if (reduced) {
      for (const pose of this.poses) pose.hoist = 0
      return
    }
    this.elapsed = (this.elapsed + Math.max(0, dt)) % this.period
    let local = this.elapsed
    for (const stage of this.stages) {
      if (local < stage.duration) {
        for (const [i, { leg, delay }] of stage.departures.entries()) {
          this.poses[i] = poseAt(leg, local - delay)
        }
        break
      }
      local -= stage.duration
    }
  }
}
