import { Group, Vector3, MathUtils, type Material } from 'three'
import {
  deriveNavigation,
  residentActorIds,
  zoneOf,
  type Assignment,
  type Office,
  type Position,
} from '@agent-office/world/scene'
import type { OfficeMonitors } from './monitors.js'
import { hasStationSeat } from './props/catalog.js'
import { TeamCharacter } from './models.js'
import { loadAvatarCatalog, savedLook } from './avatar.js'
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
  gate?: string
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
  private gateHolder = ''
  private gateReady = 0
  readonly openGates = new Set<string>()
  private readonly showerGates = new Map<string, string>()
  private wasReduced = false
  private destination = new Vector3()
  readonly workingPlaces = new Set<string>()
  private lockHolders = new Map<string, string>()

  private members?: Set<string>
  constructor(office: Office, private badgeMaterial?: Material, private monitors?: OfficeMonitors) {
    this.office = office
    for (const [id, item] of Object.entries(office.world.items))
      if (item.gateFor && item.gateSide) this.showerGates.set(item.gateFor + '/' + item.gateSide, id)
    this.nav = deriveNavigation(office)
    for (const id of residentActorIds(office)) this.actors.set(id, this.spawn(id))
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
      this.badgeMaterial,
      this.monitors?.forItem(id, id),
    )
    if (avatar.parts || avatar.colors)
      void loadAvatarCatalog()
        .then((catalog) => model.setAvatar(savedLook(catalog, avatar)))
        .catch(console.warn)
    const desks = Object.entries(this.office.world.items)
    const homeOf = ([key, item]: (typeof desks)[number]) => key + '/' + (item.workSpots[0]?.id ?? 'work')
    const occupied = new Set<string>()
    for (const actor of this.actors.values()) occupied.add(actor.home)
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
    if (!this.members || this.members.has(id)) this.group.add(model.object)
    const outside = this.nav.nodes['entrance/outside']
    const arrivals = outside && home ? this.walkEntrance('entrance/outside', home) : []
    if (arrivals.length) model.object.position.set(...outside)
    return {
      model,
      home,
      yaw,
      desk: !!desk,
      speakingUntil: 0,
      resident: desk?.[1].deskOwner === id,
      transit: arrivals.length > 0,
      node: arrivals.length ? 'entrance/outside' : home,
      queue: arrivals,
      jobs: [] as string[],
      state: { phase: '대기', suited: false } as PersonState,
      elapsed: 0,
      current: '',
      idle: id.length * 3,
    }
  }
  filterMembers(ids?: string[]) {
    this.members = ids && new Set(ids)
    for (const [id, { model }] of this.actors) {
      if (!this.members || this.members.has(id)) {
        if (!model.object.parent) this.group.add(model.object)
      } else model.object.removeFromParent()
    }
  }
  private walkEntrance(from: string, to: string): Action[] {
    const queue: Action[] = []
    for (const node of this.nav.route(from, to, false)) {
      const crossing = from.startsWith('entrance/') && node.startsWith('entrance/')
      if (crossing)
        queue.push({
          phase: '사원증 태그',
          place: 'entrance',
          clip: 'scan_badge',
          duration: 1.1,
          yaw: Math.atan2(
            this.nav.nodes[node][0] - this.nav.nodes[from][0],
            this.nav.nodes[node][2] - this.nav.nodes[from][2],
          ),
        })
      queue.push({
        phase: crossing ? '게이트 통과' : '이동',
        point: this.nav.nodes[node],
        node,
        place: crossing ? 'entrance' : undefined,
      })
      from = node
    }
    return queue
  }
  speaker(id: string, time: number) {
    if (!id.startsWith('agent/')) return
    if (!this.actors.has(id)) this.actors.set(id, this.spawn(id))
    const actor = this.actors.get(id)!
    if (actor.speakingUntil >= time + 6500) return
    actor.speakingUntil = time + 6500
    if (!actor.model.object.visible && actor.node === 'entrance/outside' && !actor.queue.length) {
      actor.queue = this.walkEntrance(actor.node, actor.home)
      actor.transit = true
      actor.model.object.visible = true
    }
  }
  showReplayActors(present: Set<string>) {
    for (const id of present)
      if (id.startsWith('agent/') && !this.actors.has(id)) this.actors.set(id, this.spawn(id))
    for (const [id, actor] of this.actors) actor.model.object.visible = actor.resident || present.has(id)
  }
  sync(assignments: Assignment[], initial: boolean) {
    this.assignments = new Map(assignments.map((a) => [a.id, a]))
    for (const id of this.seen) if (!this.assignments.has(id)) this.seen.delete(id)
    for (const a of assignments) {
      if (!a.actor.startsWith('agent/') || !a.spot || a.status === 'waiting' || this.seen.has(a.id)) continue
      this.seen.add(a.id)
      if (initial && !['running', 'started'].includes(a.status)) continue
      if (!this.actors.has(a.actor)) this.actors.set(a.actor, this.spawn(a.actor))
      const actor = this.actors.get(a.actor)!
      if (!actor.model.object.visible && actor.node === 'entrance/outside') {
        actor.queue = this.walkEntrance(actor.node, actor.home)
        actor.transit = true
      }
      actor.jobs.push(a.id)
    }
  }
  private plan(actor: ReturnType<People['spawn']>, a: Assignment) {
    let from = actor.node
    const queue = actor.queue
    const walk = (node: string) => {
      for (const next of this.nav.route(from, node, !!a.gowning)) {
        const lock = Object.entries(this.office.world.items).find(
          ([id, item]) =>
            item.capabilities.includes('gown') && next.startsWith(id + '/') && from.startsWith(id + '/'),
        )
        const entering =
          !!lock && next === lock[0] + '/' + lock[1].workSpots.find((s) => s.use === 'exit')?.id
        const approach = lock && this.showerGates.get(lock[0] + (entering ? '/entry' : '/exit'))
        const departure = lock && this.showerGates.get(lock[0] + (entering ? '/exit' : '/entry'))
        if (lock && a.gowning) {
          const point = lock[1].pose.slice(0, 3) as Position
          if (approach) {
            const reader = this.office.world.items[approach]
            queue.push({ phase: '출입증 확인', clip: 'scan_badge', duration: 1, place: lock[0],
              gate: approach, yaw: MathUtils.degToRad(reader.pose[3] + 180) })
          }
          queue.push(
            { phase: entering ? 'outer-entry' : 'inner-exit', point, place: lock[0], gate: approach },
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
          phase: lock ? (entering ? 'inner-entry' : 'outer-exit') : '이동',
          place: lock?.[0],
          gate: departure,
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
    const candidates = [...this.actors.values()].filter((a) => a.resident && a.desk && !a.queue.length && !a.jobs.length)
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
      this.nav.route(a, b, false).map((node) => ({ phase: '이동', point: this.nav.nodes[node], node }))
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
  update(dt: number, reduced: boolean, replay = false) {
    this.clock += dt
    this.openGates.clear()
    if (reduced) this.gateHolder = ''
    const passages = new Map<string, { phase: string; progress: number }>()
    if (reduced) this.lockHolders.clear()
    if (!reduced) this.idleErrand()
    for (const [id, actor] of this.actors) {
      const { model, queue } = actor
      if (reduced) {
        const job = [...this.assignments.values()].find(
          (a) => a.actor === id && a.spot && a.status === 'running',
        )
        const node = job?.spot ?? actor.home
        actor.transit = false
        if (!replay) model.object.visible = actor.resident || !!job || Date.now() < actor.speakingUntil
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
      if (!actor.transit && !actor.current && actor.jobs.length && actor.elapsed === 0) queue.length = 0
      if (
        !queue.length &&
        !actor.resident &&
        Date.now() >= actor.speakingUntil &&
        !actor.jobs.length &&
        actor.node !== 'entrance/outside' &&
        this.nav.nodes['entrance/outside']
      ) {
        queue.push(...this.walkEntrance(actor.node, 'entrance/outside'))
        actor.transit = true
      }
      if (!queue.length && actor.jobs.length) {
        if (actor.node === 'entrance/outside') {
          queue.push(...this.walkEntrance(actor.node, actor.home))
          actor.transit = true
          model.object.visible = true
          if (queue.length) continue
        }
        const job = this.assignments.get(actor.jobs.shift()!)
        if (job) this.plan(actor, job)
      }
      const action = queue[0]
      if (!action) {
        if (!actor.resident && Date.now() >= actor.speakingUntil && (actor.node === 'entrance/outside' || !this.nav.nodes['entrance/outside'])) {
          this.group.remove(model.object)
          model.dispose()
          this.actors.delete(id)
          continue
        }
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
      const lock =
        action.place && this.office.world.items[action.place]?.capabilities.includes('gown')
          ? action.place
          : undefined
      if (lock) {
        const holder = this.lockHolders.get(lock)
        if (passages.has(lock) || (holder && holder !== id)) {
          actor.state.phase = '출입 대기'
          actor.state.place = lock
          model.setState('idle')
          model.tick(dt)
          continue
        }
        this.lockHolders.set(lock, id)
      }
      if (
        action.suit !== undefined &&
        actor.state.suited !== action.suit &&
        model.prepareSuit(action.suit) === 'loading'
      )
        continue
      if (action.place === 'entrance') {
        if ((this.gateHolder && this.gateHolder !== id) || this.clock < this.gateReady) {
          if (actor.node === 'entrance/outside') model.object.visible = false
          model.setState('idle')
          continue
        }
        this.gateHolder = id
        model.object.visible = true
        if (action.phase === '게이트 통과' || actor.elapsed >= 0.75) this.openGates.add('entrance')
      }
      if (action.gate && (action.point || actor.elapsed >= 0.75)) this.openGates.add(action.gate)
      actor.elapsed += dt
      void model.setProp(null)
      const duration = action.duration ?? model.getMotion(action.clip ?? '')?.clip.duration ?? 3
      actor.state.phase = action.phase
      actor.state.place = action.place
      let done = actor.elapsed >= duration
      let progress = Math.min(1, actor.elapsed / duration)
      if (action.point) {
        this.destination.set(...action.point)
        const p = model.object.position,
          distance = p.distanceTo(this.destination)
        if (distance > 0.01)
          model.object.rotation.y = Math.atan2(this.destination.x - p.x, this.destination.z - p.z)
        done = distance <= dt * 5
        if (done) p.copy(this.destination)
        else p.lerp(this.destination, (dt * 5) / distance)
        if (lock) progress = done ? 1 : actor.elapsed / (actor.elapsed + p.distanceTo(this.destination) / 5)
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
      if (lock) passages.set(lock, { phase: action.phase, progress })
      model.tick(dt, action.suit !== undefined ? Math.min(duration, actor.elapsed) : undefined)
      if (done) {
        if (action.node) actor.node = action.node
        queue.shift()
        if (lock && queue[0]?.place !== lock) this.lockHolders.delete(lock)
        if (action.phase === '게이트 통과') {
          this.gateHolder = ''
          this.gateReady = this.clock + 0.45
        }
        if (!queue.length) {
          actor.transit = false
          actor.current = ''
        }
        actor.elapsed = 0
      }
    }
    this.wasReduced = reduced
    this.workingPlaces.clear()
    for (const actor of this.actors.values()) {
      if (actor.state.phase === '작업' && actor.state.place) this.workingPlaces.add(actor.state.place)
    }
    return passages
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
