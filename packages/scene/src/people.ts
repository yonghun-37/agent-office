import { Group, Vector3, MathUtils } from 'three'
import {
  deriveNavigation,
  zoneOf,
  type Assignment,
  type Office,
  type Position,
} from '@agent-office/world/scene'
import { hasStationSeat } from './props/catalog.js'
import { TeamCharacter } from './models.js'
import { avatarPartSlots, loadAvatarCatalog, presetAvatar } from './avatar.js'
import { suitAt, workAnimation } from './logic.js'

type Action = {
  phase: string
  point?: Position
  clip?: string
  duration?: number
  node?: string
  suit?: boolean
  yaw?: number
  place?: string
}
export interface PersonState {
  phase: string
  place?: string
  suited: boolean
}

export class People {
  readonly group = new Group()
  readonly actors = new Map<string, ReturnType<People['spawn']>>()
  private nav: ReturnType<typeof deriveNavigation>
  private assignments = new Map<string, Assignment>()
  private seen = new Set<string>()
  private office: Office
  private clock = 0
  private nextBreak = 42
  private errand = 0
  private wasReduced = false
  private destination = new Vector3()

  constructor(office: Office) {
    this.office = office
    this.nav = deriveNavigation(office)
    for (const item of Object.values(office.world.items)) {
      if (item.deskOwner && !this.actors.has(item.deskOwner))
        this.actors.set(item.deskOwner, this.spawn(item.deskOwner))
    }
  }
  private spawn(id: string) {
    const avatar = this.office.avatars[id] ?? {}
    const role = avatar.preset ?? 'generic'
    const asset = (name: string) => '/assets/characters/' + name + '.glb'
    const suit = avatar.legacySuit ?? role + '-suit'
    const model = new TeamCharacter(
      {
        default: { asset: asset('generic'), animationBank: asset('animations'), scale: 1.35 },
        [role]: { asset: asset(role) },
        [suit]: { asset: asset(suit) },
      },
      { id, character: role, suit, color: avatar.recolor?.accent ?? '#447985', recolor: avatar.recolor },
    )
    if (avatar.parts || avatar.colors)
      void loadAvatarCatalog()
        .then((catalog) => {
          const look = presetAvatar(catalog, role, avatar.recolor)
          for (const slot of avatarPartSlots) {
            const p = avatar.parts?.[slot]
            if (typeof p === 'string' && catalog.parts[slot].includes(p)) look[slot] = p
          }
          if (Array.isArray(avatar.parts?.accessories))
            look.accessories = avatar.parts.accessories.filter((p) => catalog.parts.accessories.includes(p))
          Object.assign(look.colors, avatar.colors)
          return model.setAvatar(look)
        })
        .catch(console.warn)
    const desks = Object.entries(this.office.world.items)
    const homeOf = ([key, item]: (typeof desks)[number]) => key + '/' + (item.workSpots[0]?.id ?? 'work')
    const occupied = new Set(Array.from(this.group.children, (child) => child.userData.home as string))
    const available = desks.filter(
      (entry) =>
        !entry[1].deskOwner &&
        zoneOf(this.office, entry[1].room) === 'office' &&
        this.nav.nodes[homeOf(entry)] &&
        !occupied.has(homeOf(entry)),
    )
    const desk =
      desks.find(([, item]) => item.deskOwner === id) ??
      available.find(([, item]) => item.type === 'workstation' || item.type === 'desk')
    const home = desk ? homeOf(desk) : available[0] ? homeOf(available[0]) : Object.keys(this.nav.nodes)[0]
    model.object.userData.home = home
    if (home) model.object.position.set(...this.nav.nodes[home])
    const yaw = desk ? MathUtils.degToRad(desk[1].pose[3] + (desk[1].workSpots[0]?.yawDeg ?? 0)) : 0
    model.object.rotation.y = yaw
    model.object.userData.entity = id
    this.group.add(model.object)
    return {
      model,
      home,
      yaw,
      desk: !!desk,
      node: home,
      queue: [] as Action[],
      jobs: [] as string[],
      state: { phase: '대기', suited: false } as PersonState,
      elapsed: 0,
      current: '',
      idle: id.length * 3,
    }
  }
  sync(assignments: Assignment[], initial: boolean) {
    this.assignments = new Map(assignments.map((a) => [a.id, a]))
    for (const id of this.seen) if (!this.assignments.has(id)) this.seen.delete(id)
    for (const a of assignments) {
      if (!a.spot || a.status === 'waiting' || this.seen.has(a.id)) continue
      this.seen.add(a.id)
      if (initial && !['running', 'started'].includes(a.status)) continue
      if (!this.actors.has(a.actor)) this.actors.set(a.actor, this.spawn(a.actor))
      this.actors.get(a.actor)!.jobs.push(a.id)
    }
  }
  private plan(actor: ReturnType<People['spawn']>, a: Assignment) {
    let from = actor.node
    const queue = actor.queue
    const walk = (node: string) => {
      for (const next of this.nav.route(from, node)) {
        const lock = Object.entries(this.office.world.items).find(
          ([id, item]) =>
            item.capabilities.includes('gown') && next.startsWith(id + '/') && from.startsWith(id + '/'),
        )
        if (lock && a.gowning) {
          const entering = next === lock[0] + '/' + lock[1].workSpots.find((s) => s.use === 'exit')?.id
          const point = lock[1].pose.slice(0, 3) as Position
          queue.push(
            { phase: '출입증 확인', clip: 'scan_badge', duration: 1, place: lock[0] },
            { phase: entering ? 'outer-entry' : 'inner-exit', point, place: lock[0] },
            {
              phase: entering ? 'shower' : 'exit-shower',
              clip: entering ? a.gowning.entryShower : a.gowning.exitShower,
              duration: 2.5,
              place: lock[0],
              yaw: 0.45,
            },
            {
              phase: '환복',
              clip: entering ? a.gowning.gown : a.gowning.ungown,
              suit: entering,
              place: lock[0],
              yaw: 0.45,
            },
          )
        }
        queue.push({
          phase: lock ? (next.endsWith('/exit') ? 'inner-entry' : 'outer-exit') : '이동',
          point: this.nav.nodes[next],
          node: next,
        })
        from = next
      }
      return from === node
    }
    for (const place of [...new Set([...a.tour, ...(a.place ? [a.place] : [])])]) {
      const item = this.office.world.items[place]
      const node = place === a.place && a.spot ? a.spot : place + '/' + (item?.workSpots[0]?.id ?? 'work')
      if (!item || !walk(node)) continue
      const seated = item.capabilities.includes('seat') || hasStationSeat(item.type)
      const spot = item.workSpots.find((s) => node === place + '/' + s.id)
      queue.push({
        phase: '작업',
        place,
        clip: workAnimation(a, seated),
        duration: place === a.place ? 2 : 1,
        yaw: MathUtils.degToRad(item.pose[3] + (spot?.yawDeg ?? 180)),
      })
      if (place === a.place) queue.push({ phase: '작업 결과', place, duration: 1 })
    }
    walk(actor.home)
    actor.current = a.id
  }
  // Idle errands use real office work points. A native assignment takes priority at the next waypoint.
  private idleErrand() {
    if (this.clock < this.nextBreak) return
    this.nextBreak = this.clock + 38
    const candidates = [...this.actors.values()].filter((a) => a.desk && !a.queue.length && !a.jobs.length)
    const places = Object.entries(this.office.world.items).filter(
      ([, i]) =>
        i.visitable !== false &&
        ['catalogShelf', 'evidenceBoard', 'libraryShelf', 'officeCopier'].includes(i.type),
    )
    if (!candidates.length || !places.length) return
    const actor = candidates[this.errand % candidates.length],
      [place, item] = places[this.errand++ % places.length]
    const spot = place + '/' + (item.workSpots[0]?.id ?? 'work')
    const route = (a: string, b: string): Action[] =>
      this.nav.route(a, b).map((node) => ({ phase: '이동', point: this.nav.nodes[node], node }))
    const outward = route(actor.node, spot),
      back = route(spot, actor.home)
    if (!outward.length || !back.length) return
    actor.current = ''
    actor.queue.push(
      ...outward,
      {
        phase: '자료 확인',
        place,
        duration: 3,
        clip: item.type === 'evidenceBoard' ? 'write_whiteboard' : 'read_screen',
        yaw: MathUtils.degToRad(item.pose[3] + (item.workSpots[0]?.yawDeg ?? 180)),
      },
      ...back,
    )
  }
  update(dt: number, reduced: boolean) {
    this.clock += dt
    let passage = { phase: 'office', progress: 0, place: '' }
    if (!reduced) this.idleErrand()
    for (const [id, actor] of this.actors) {
      const { model, queue } = actor
      if (reduced) {
        const job = [...this.assignments.values()].find(
          (a) => a.actor === id && a.spot && a.status === 'running',
        )
        const node = job?.spot ?? actor.home
        if (this.nav.nodes[node]) model.object.position.set(...this.nav.nodes[node])
        model.object.rotation.y = job?.place
          ? MathUtils.degToRad(this.office.world.items[job.place].pose[3] + 180)
          : actor.yaw
        void model.setSuit(!!job?.gowning)
        void model.setProp(null)
        model.setState(job?.motion ?? (actor.desk ? 'typing' : 'idle'))
        model.tick(0)
        actor.state = { phase: job ? '작업' : '대기', place: job?.place ?? undefined, suited: !!job?.gowning }
        actor.node = node
        actor.elapsed = 0
        actor.current = job?.id ?? ''
        queue.length = 0
        actor.jobs.length = 0
        continue
      }
      if (this.wasReduced && actor.current) actor.jobs.push(actor.current)
      if (!actor.current && actor.jobs.length && actor.elapsed === 0) queue.length = 0
      if (!queue.length && actor.jobs.length) {
        const job = this.assignments.get(actor.jobs.shift()!)
        if (job) this.plan(actor, job)
      }
      const action = queue[0]
      if (!action) {
        actor.state = { phase: '대기', suited: false }
        model.object.rotation.y = actor.yaw
        const clips = actor.desk
          ? ['typing', 'mouse_click', 'seated:take_notes', 'sit_idle']
          : ['idle', 'think', 'look_at_watch']
        const clip = clips[Math.floor((this.clock + actor.idle) / 8) % clips.length]
        model.setState(clip)
        void model.setProp(clip === 'seated:take_notes' ? 'clipboard' : null)
        model.tick(dt)
        continue
      }
      if (
        action.suit !== undefined &&
        actor.state.suited !== action.suit &&
        model.prepareSuit(action.suit) === 'loading'
      )
        continue
      actor.elapsed += dt
      void model.setProp(null)
      const duration = action.duration ?? model.getMotion(action.clip ?? '')?.clip.duration ?? 3
      actor.state.phase = action.phase
      actor.state.place = action.place
      let done = actor.elapsed >= duration
      if (action.point) {
        this.destination.set(...action.point)
        const p = model.object.position,
          distance = p.distanceTo(this.destination)
        if (distance > 0.01)
          model.object.rotation.y = Math.atan2(this.destination.x - p.x, this.destination.z - p.z)
        done = distance <= dt * 5
        if (done) p.copy(this.destination)
        else p.lerp(this.destination, (dt * 5) / distance)
        model.setState('walk')
      } else {
        if (action.yaw !== undefined) model.object.rotation.y = action.yaw
        model.setState(
          action.phase === '작업 결과'
            ? (this.assignments.get(actor.current)?.motion ?? 'idle')
            : (action.clip ?? 'idle'),
        )
        if (
          action.suit !== undefined &&
          suitAt(actor.elapsed, duration, model.getMotion(action.clip!)?.suitSwapFrame)
        ) {
          actor.state.suited = action.suit
          void model.setSuit(action.suit)
        }
        const job = this.assignments.get(actor.current)
        if (action.phase === '작업' && action.place === job?.place && job?.status === 'running') done = false
      }
      if (action.place && this.office.world.items[action.place]?.capabilities.includes('gown'))
        passage = {
          phase: action.phase,
          progress: Math.min(1, actor.elapsed / duration),
          place: action.place,
        }
      model.tick(dt, action.suit !== undefined ? Math.min(duration, actor.elapsed) : undefined)
      if (done) {
        if (action.node) actor.node = action.node
        queue.shift()
        actor.elapsed = 0
      }
    }
    this.wasReduced = reduced
    return passage
  }
  attending(place: string) {
    for (const actor of this.actors.values()) {
      if (actor.current && (actor.state.place === place || actor.queue.some((a) => a.place === place)))
        return true
    }
    return false
  }
  dispose() {
    for (const actor of this.actors.values()) actor.model.dispose()
  }
}
