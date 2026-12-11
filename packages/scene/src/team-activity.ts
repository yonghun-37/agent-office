import { cardWorkingOverride, placeMotion, cardActivity, motionCardPlaces, sceneHash, zoneOf, type MotionCardId, type Office, type Position } from '@agent-office/world/scene'
import type { Action } from './people.js'

export interface TeamQuestion {
  id: string
  partId: string
  startedAt: number
  finishedAt?: number
  workIds?: string[]
}

export interface TeamActivity {
  actor: string
  kind: 'work' | 'ambient'
  motion: string
  place?: string
}

export const preparationGown = {
  gown: 'gown_classic', ungown: 'degown_classic', entryShower: 'air_shower_turn', exitShower: 'air_shower_turn',
}

interface Home { home: string; yaw: number }
interface Leg {
  action: Action
  start: number
  end: number
  from: Position
  to: Position
  node: string
  suited: boolean
  yaw: number
}
interface Track {
  place: string
  home: string
  legs: Leg[]
  start: number
  quiet: boolean
  locks: string[]
}
type Walk = (from: string, to: string, gown?: typeof preparationGown) => Action[]

function position(leg: Leg, time: number, axis: 0 | 1 | 2) {
  const fraction = (time - leg.start) / (leg.end - leg.start)
  return leg.from[axis] + (leg.to[axis] - leg.from[axis]) * fraction
}

// Test closest approach over the shared time interval, including crossings between rendered frames.
function overlaps(left: Leg, right: Leg) {
  const start = Math.max(left.start, right.start), end = Math.min(left.end, right.end)
  if (start > end) return false
  if (left.action.place && left.action.place === right.action.place) return true
  const x = position(left, start, 0) - position(right, start, 0)
  const z = position(left, start, 2) - position(right, start, 2)
  const speed = (leg: Leg, axis: 0 | 2) => (leg.to[axis] - leg.from[axis]) / (leg.end - leg.start)
  const vx = speed(left, 0) - speed(right, 0), vz = speed(left, 2) - speed(right, 2)
  const approach = vx || vz ? Math.min(end - start, Math.max(0, -(x * vx + z * vz) / (vx * vx + vz * vz))) : 0
  return Math.hypot(x + vx * approach, z + vz * approach) < 0.63
}

function makeTrack(home: Home, origin: Position, start: number, place: string, walk: Action[], work: Action, quiet = false): Track {
  let time = 0, from = origin, node = home.home, suited = false, yaw = home.yaw
  const legs: Leg[] = []
  for (const action of [{ phase: '대기', duration: start, clip: 'sit_idle' }, ...walk, work]) {
    const to = action.point ?? from
    const distance = Math.hypot(to[0] - from[0], to[2] - from[2])
    const duration = action.point ? distance / 5 : action.duration ?? 3
    if (distance) yaw = Math.atan2(to[0] - from[0], to[2] - from[2])
    yaw = action.yaw ?? yaw
    if (duration > 0) legs.push({ action, start: time, end: time + duration, from, to, node, suited, yaw })
    time += duration
    node = action.node ?? node
    suited = action.suit ?? suited
    from = to
  }
  const locks = [...new Set(walk.flatMap(action => action.place ? [action.place] : []))]
  return { place, home: home.home, legs, start, quiet, locks }
}

const destinations: MotionCardId[] = ['equipment', 'document', 'query', 'meeting', 'catalog', 'structure', 'glossary', 'metrology']
/** A timetable derived solely from the room layout and native question. No interaction with the event interpreter. */
export function planTeamActivity(
  office: Office, question: TeamQuestion, homes: ReadonlyMap<string, Home>, nodes: Record<string, Position>, walk: Walk,
) {
  const tracks = new Map<string, Track>()
  const routed = office.parts.find(part => part.id === question.partId)
  if (!routed) return tracks
  const rank = (id: string) => sceneHash(question.id + '/' + id)
  const ordered = [...routed.memberIds].sort((a, b) => rank(a) - rank(b))
  for (const part of office.parts) {
    for (const id of part.memberIds) {
      const home = homes.get(id)
      if (!home || !nodes[home.home]) continue
      const place = home.home.slice(0, home.home.lastIndexOf('/'))
      const start = part === routed ? 0.08 + 1.15 * ordered.indexOf(id) / ordered.length : 2 + rank(id) % 9
      tracks.set(id, makeTrack(home, nodes[home.home], start, place, [], {
        phase: '준비 중', clip: part === routed && office.world.items[place] ? placeMotion(office.world.items[place], rank(id)) : 'seated:take_notes', duration: Infinity,
      }, part !== routed))
    }
  }
  // Reserve all desks first. A path must also clear teammates who have yet to leave.
  let equipmentPending = true
  function assign(id: string, index: number, corner?: string) {
    const desk = tracks.get(id)
    if (!desk) return false
    const home = homes.get(id)!
    const approach = corner ? walk(home.home, corner) : []
    if (corner && approach.at(-1)?.node !== corner) return false
    const others = [...tracks].filter(([member]) => member !== id).map(([, track]) => track)
    const accept = (track: Track) =>
      !others.some(other => other.legs.some(b => track.legs.some(a => overlaps(a, b))))
    const offset = index % destinations.length
    const rotated = [...destinations.slice(offset), ...destinations.slice(0, offset)]
    // A seated neighbour can block the first worker's path into the fab. Give
    // subsequent workers a chance to cover equipment until one route is safe.
    const cards = equipmentPending ? ['equipment' as const, ...rotated.filter(card => card !== 'equipment')] : rotated
    for (const card of cards) {
      const definition = Object.values(office.activities).find(activity => activity.motionCard === card) ?? cardActivity(card)
      const places = motionCardPlaces(office, card, id).sort((a, b) => rank(a) - rank(b))
      if (card === 'meeting' && definition.places.includes('room-type:meeting')) places.unshift(...Object.keys(office.world.items).filter(key => {
        const item = office.world.items[key]
        return item.type === 'evidenceBoard' && item.visitable !== false && zoneOf(office, item.room) === 'office'
      }))
      for (const place of places) {
        const item = office.world.items[place]
        const spot = item.workSpots[0]
        if (!spot) continue
        const node = place + '/' + spot.id
        const gown = zoneOf(office, item.room) === 'cleanroom' ? preparationGown : undefined
        const path = walk(corner ?? home.home, node, gown)
        if (path.at(-1)?.node !== node) continue
        const route = corner ? [...approach, ...path] : path
        const work = { phase: '준비 중', clip: placeMotion(item, rank(id + '/' + place), cardWorkingOverride(definition)), yaw: (item.pose[3] + spot.yawDeg) * Math.PI / 180, duration: Infinity }
        // If two paths cross, stagger them. Keep searching other available stations if this corridor stays occupied.
        for (let start = desk.start; start < 1.95; start += 0.19) {
          const track = makeTrack(home, nodes[home.home], start, place, route, work)
          if (!accept(track)) continue
          tracks.set(id, track)
          if (card === 'equipment') equipmentPending = false
          return true
        }
      }
    }
    return false
  }
  const waiting = ordered.filter((id, index) => !assign(id, index))
  // Desks that initially blocked an aisle may now have departure times. If
  // the shortest walk still crosses a teammate, try going around this desk
  // via one of its existing navigation corners, using the same reservations.
  for (const id of waiting) {
    const desk = tracks.get(id), index = ordered.indexOf(id)
    if (!desk || assign(id, index)) continue
    const corners = Object.keys(nodes).filter(key => key.startsWith('corner/' + desk.place + '/'))
    for (const corner of corners) if (assign(id, index, corner)) break
  }
  return tracks
}

export function teamTime(question: TeamQuestion | undefined, now: number) {
  if (!question || now < question.startedAt || (question.finishedAt !== undefined && now >= question.finishedAt + 1200)) return
  return (now - question.startedAt) / 1000
}

export function teamPose(track: Track, time: number, reduced: boolean) {
  if (time < track.start || (track.quiet && (time - track.start) % 16 > 3.5)) return
  const leg = track.legs.find(segment => segment.end > time)!
  const home = track.legs[0]
  if (reduced) return {
    x: home.from[0], y: home.from[1], z: home.from[2], yaw: home.yaw, node: track.home, suited: false,
    motion: 'typing', elapsed: 0, progress: 0, action: undefined,
  }
  const elapsed = time - leg.start
  const progress = elapsed / (leg.end - leg.start)
  return {
    x: position(leg, time, 0), y: position(leg, time, 1), z: position(leg, time, 2), yaw: leg.yaw, node: leg.node,
    suited: leg.action.suit !== undefined && progress >= 0.5 ? leg.action.suit : leg.suited,
    motion: leg.action.point ? 'walk' : leg.action.clip ?? 'idle', elapsed, progress, action: leg.action,
  }
}
