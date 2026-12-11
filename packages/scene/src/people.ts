import { Group, Vector3, MathUtils, type Material } from 'three'
import {
  deriveNavigation,
  residentActorIds,
  zoneOf,
  type Assignment,
  type Office,
  type OfficeTheme,
  type Item,
  type Position,
} from '@agent-office/world/scene'
import { planTeamActivity, preparationGown, teamPose, teamTime, type TeamActivity, type TeamQuestion } from './team-activity.js'
import type { OfficeMonitors } from './monitors.js'
import { hasStationSeat } from './props/catalog.js'
import { TeamCharacter } from './models.js'
import { loadAvatarCatalog, savedLook, themeOutfit } from './avatar.js'
import { suitAt, workAnimation, workProp } from './logic.js'

export type Action = {
  phase: string
  point?: Position
  clip?: string
  duration?: number
  node?: string
  seated?: boolean
  suit?: boolean
  yaw?: number
  place?: string
  gate?: string
}
export interface PersonState {
  phase: string
  place?: string
  suited: boolean
  motion?: string
}

export class People {
  readonly group = new Group()
  readonly actors = new Map<string, ReturnType<People['spawn']>>()
  private nav: ReturnType<typeof deriveNavigation>
  private assignments = new Map<string, Assignment>()
  private latestByActor = new Map<string, Assignment>()
  private activeByActor = new Map<string, Assignment>()
  private claimedSpots = new Map<string, string>()
  private question?: TeamQuestion
  private tracks?: ReturnType<typeof planTeamActivity>
  private readonly prepRoutes = new Map<string, Action[]>()
  private readonly chambers = new Map<string, [string, Item]>()
  private poses = new Map<string, NonNullable<ReturnType<typeof teamPose>>>()
  private turnWorkers = new Set<string>()
  private turnSpots = new Set<string>()
  private turnLocks = new Set<string>()
  private reservationsDirty = true
  readonly teamActivity: TeamActivity[] = []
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
  constructor(
    office: Office,
    private badgeMaterial?: Material,
    private monitors?: OfficeMonitors,
    private theme: OfficeTheme = 'default',
    navigation = deriveNavigation(office),
    previousResidents?: ReadonlySet<string>,
  ) {
    this.office = office
    for (const [id, item] of Object.entries(office.world.items)) {
      if (item.gateFor && item.gateSide) this.showerGates.set(item.gateFor + '/' + item.gateSide, id)
      if (item.capabilities.includes('gown'))
        for (const spot of item.workSpots) this.chambers.set(id + '/' + spot.id, [id, item])
    }
    this.nav = navigation
    for (const id of residentActorIds(office)) {
      this.actors.set(id, this.spawn(id, previousResidents !== undefined && !previousResidents.has(id)))
    }
  }
  private spawn(id: string, enter = false) {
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
      this.office.display.themeOutfits !== false && this.theme !== 'default'
        ? look => themeOutfit(look,this.theme,id) : undefined,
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
    const arrivals = enter && outside && home ? this.walkEntrance('entrance/outside', home) : []
    if (arrivals.length) model.object.position.set(...outside)
    else model.setState(desk ? 'sit_idle' : 'idle')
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
      held: undefined as Assignment | undefined,
      idle: id.length * 3,
      errand: false,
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
  speaker(id: string, time: number, initial = false) {
    if (!id.startsWith('agent/')) return
    if (!this.actors.has(id)) this.actors.set(id, this.spawn(id, !initial))
    const actor = this.actors.get(id)!
    if (actor.speakingUntil >= time + 6500) return
    actor.speakingUntil = time + 6500
  }
  showReplayActors(present: Set<string>) {
    for (const id of present)
      if (id.startsWith('agent/') && !this.actors.has(id)) this.actors.set(id, this.spawn(id))
    for (const [id, actor] of this.actors) actor.model.object.visible = actor.resident || present.has(id)
  }
  setTeamQuestion(question?: TeamQuestion) {
    const prev = this.question
    this.question = question
    this.reservationsDirty = true
    if (prev?.id === question?.id && prev?.partId === question?.partId && prev?.startedAt === question?.startedAt) return
    this.tracks = undefined
  }
  private preparationWalk(from: string, to: string, gown?: Assignment['gowning']) {
    const key = JSON.stringify([from, to, !!gown])
    let route = this.prepRoutes.get(key)
    if (!route) {
      route = this.walk(from, to, gown)
      this.prepRoutes.set(key, route)
    }
    return route
  }
  private prepareTracks(question: TeamQuestion) {
    return planTeamActivity(this.office, question, this.actors, this.nav.nodes, (from, to, gown) =>
      this.preparationWalk(from, to, gown))
  }
  private reserveTurnWork() {
    this.turnWorkers.clear()
    this.turnSpots.clear()
    this.turnLocks.clear()
    if (!this.question || this.office.display.teamActivity === false) return
    const reservePassage = (job: Assignment) => {
      const home = this.actors.get(job.actor)?.home
      if (!job.gowning || !home || !job.spot) return
      for (const action of this.preparationWalk(home, job.spot, preparationGown)) {
        if (action.place) this.turnLocks.add(action.place)
      }
    }
    for (const id of this.question.workIds ?? []) {
      const job = this.assignments.get(id)
      if (!job?.spot) continue
      this.turnWorkers.add(job.actor)
      this.turnSpots.add(job.spot)
      reservePassage(job)
    }
    for (const job of this.activeByActor.values()) reservePassage(job)
  }
  workLabel(id: string) {
    const actor = this.actors.get(id)
    const job = this.activeByActor.get(id) ?? this.assignments.get(actor?.current || actor?.jobs[0] || '')
    if (!job) return
    return job.label && job.tool && job.label !== job.tool ? job.label + ' · ' + job.tool : job.tool ?? job.label
  }
  tooltip(id: string) {
    const actor = this.actors.get(id)
    if (!actor) return ''
    const name = this.office.avatars[id]?.displayName ?? id.slice(6)
    return name + ' · ' + (this.workLabel(id) ?? actor.state.phase)
  }
  sync(assignments: Assignment[], initial: boolean, replay = false) {
    this.activeByActor.clear()
    this.latestByActor.clear()
    this.claimedSpots.clear()
    for (const job of assignments) {
      if (job.spot) this.latestByActor.set(job.actor, job)
      if (!job.spot || !['running', 'started'].includes(job.status)) continue
      this.activeByActor.set(job.actor, job)
      this.claimedSpots.set(job.spot, job.actor)
    }
    const previous = this.assignments
    this.assignments = new Map(assignments.map((a) => [a.id, a]))
    this.reservationsDirty = true
    for (const id of this.seen) if (!this.assignments.has(id)) this.seen.delete(id)
    for (const a of assignments) {
      if (a.fabSession && previous.get(a.id)?.place !== a.place && this.seen.has(a.id)) {
        const actor = this.actors.get(a.actor)
        if (actor?.current === a.id && !actor.transit) {
          // The desk job has become a fab job. Finish the current walking edge.
          const edge = actor.queue[0]?.point ? actor.queue[0] : undefined
          actor.queue = edge ? [edge] : []
          actor.transit = !!edge
          actor.elapsed = 0
          actor.current = ''
        }
        if (!actor?.jobs.includes(a.id)) this.seen.delete(a.id)
      }
      // Native execute can briefly claim the desk before its nested MCP rows arrive.
      // While the actor is in the fab, only dispatch a wrapper once it has independent finished work.
      if (a.tool === 'execute' && a.status === 'running' && this.actors.get(a.actor)?.held) continue
      if (!a.actor.startsWith('agent/') || !a.spot || a.status === 'waiting' || this.seen.has(a.id)) continue
      this.seen.add(a.id)
      if (initial && !['running', 'started'].includes(a.status) &&
          !(a.returnAt && a.returnAt > Date.now() && this.latestByActor.get(a.actor) === a)) continue
      if (!this.actors.has(a.actor)) this.actors.set(a.actor, this.spawn(a.actor, !initial && !replay))
      this.actors.get(a.actor)!.jobs.push(a.id)
    }
  }
  private walk(from: string, to: string, gowning?: Assignment['gowning']): Action[] {
    const queue: Action[] = []
    // Between work spots in the same zone keep the entire walk on that side of the shower.
    const local = this.nav.route(from, to, false)
    const path = local.length || !gowning ? local : this.nav.route(from, to, true)
    for (const next of path) {
      const chamber = this.chambers.get(next)
      const lock = chamber && from.startsWith(chamber[0] + '/') ? chamber : undefined
      const entering =
        !!lock && next === lock[0] + '/' + lock[1].workSpots.find((s) => s.use === 'exit')?.id
      const approach = lock && this.showerGates.get(lock[0] + (entering ? '/entry' : '/exit'))
      const departure = lock && this.showerGates.get(lock[0] + (entering ? '/exit' : '/entry'))
      if (lock && gowning) {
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
            clip: entering ? gowning.entryShower : gowning.exitShower,
            duration: 2.5,
            place: lock[0],
            yaw: 0.45,
          },
          {
            phase: '환복',
            clip: entering ? gowning.gown : gowning.ungown,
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
    return queue
  }
  private plan(actor: ReturnType<People['spawn']>, a: Assignment) {
    let from = actor.node
    const queue = actor.queue
    const gowning = a.gowning ?? (actor.state.suited ? preparationGown : undefined)
    const walk = (node: string) => {
      const route = this.walk(from, node, gowning)
      queue.push(...route)
      if (route.at(-1)?.node === node) from = node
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
        clip: workAnimation(a, seated, place),
        duration: place === a.place ? 2 : 1,
        yaw: MathUtils.degToRad(item.pose[3] + (spot?.yawDeg ?? 180)),
      })
      if (place === a.place) queue.push({ phase: '작업 결과', place, seated, duration: 1 })
    }
    actor.held = a.fabSession ? a : undefined
    if (!actor.held) walk(actor.home)
    actor.current = a.id
  }
  // Idle errands use real office work points. A native assignment takes priority at the next waypoint.
  private idleErrand() {
    if (this.clock < this.nextBreak) return
    this.nextBreak = this.clock + 38
    const candidates = [...this.actors].filter(([id, a]) =>
      a.resident && a.desk && !a.held && !a.queue.length && !a.jobs.length && !this.poses.has(id))
      .map(([, actor]) => actor)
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
    actor.errand = true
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
  private releasePreparation(id: string, actor: ReturnType<People['spawn']>, returnHome: boolean) {
    const pose = this.poses.get(id)
    if (!pose) return
    this.poses.delete(id)
    const action = pose.action
    // Follow the rest of the current nav edge before dispatching the native job.
    // Inside a shower, the safe endpoint is on the side matching the current outfit.
    let node = pose.node, gate = action?.gate, phase = '이동'
    if (action?.place && this.office.world.items[action.place]?.capabilities.includes('gown')) {
      const side = pose.suited ? 'exit' : 'entry'
      const spot = this.office.world.items[action.place].workSpots.find(s => s.use === side)
      if (spot) node = action.place + '/' + spot.id
      gate = this.showerGates.get(action.place + '/' + side)
      phase = pose.suited ? 'inner-entry' : 'outer-exit'
    } else if (action?.node) node = action.node
    const endpoint = this.nav.nodes[node]
    if (endpoint && actor.model.object.position.distanceTo(this.destination.set(...endpoint)) > 0.01)
      actor.queue.push({ phase, point: endpoint, node, place: action?.place, gate })
    else actor.node = node
    if (returnHome) actor.queue.push(...this.walk(node, actor.home, pose.suited ? preparationGown : undefined))
    actor.transit = actor.queue.length > 0
    actor.elapsed = 0
  }
  update(dt: number, reduced: boolean, replay = false, now = Date.now(), reducePreparation = reduced && !replay) {
    this.clock += dt
    this.openGates.clear()
    if (reduced) this.gateHolder = ''
    const passages = new Map<string, { phase: string; progress: number }>()
    if (reduced) this.lockHolders.clear()
    const time = teamTime(this.question, now)
    if (time !== undefined && this.question && this.office.display.teamActivity !== false) {
      this.tracks ??= this.prepareTracks(this.question)
      if (this.reservationsDirty) {
        this.reserveTurnWork()
        this.reservationsDirty = false
      }
    }
    this.teamActivity.length = 0
    if (time === undefined && !reduced) this.idleErrand()
    for (const [id, actor] of this.actors) {
      const { model, queue } = actor
      const latest = this.latestByActor.get(id)
      // Replay shows the recorded FAB hold. In live reduced motion, a completed job
      // immediately settles at home instead of moving on a second, timed transition.
      const held = reduced && replay && latest?.returnAt && now < latest.returnAt ? latest : undefined
      const job = this.activeByActor.get(id) ?? held
      const track = this.office.display.teamActivity === false ? undefined : this.tracks?.get(id)
      const spot = track?.legs.at(-1)?.node
      const claimed = spot && this.claimedSpots.has(spot) && this.claimedSpots.get(spot) !== id
      const native = job ?? (!replay ? this.assignments.get(actor.current || actor.jobs[0]) : undefined)
      if (native) this.teamActivity.push({ actor: id, kind: 'work', place: native.place ?? undefined, motion: native.motion })
      const reserved = claimed || (spot && this.turnSpots.has(spot)) ||
        (this.turnLocks.size > 0 && track?.locks.some(lock => this.turnLocks.has(lock)))
      const eligible = time !== undefined && track && !actor.held && !native && !this.turnWorkers.has(id)
      // Yield native destinations and access chambers. A displaced preparer continues at their own desk.
      if (eligible && reserved && !reduced && this.poses.get(id)?.action)
        this.releasePreparation(id, actor, true)
      const returning = reserved && !reduced && actor.transit && queue.length > 0
      const pose = eligible && !returning ? teamPose(track, time, reducePreparation || !!reserved) : undefined
      if (pose && track) {
        const place = reserved || reducePreparation ? track.home.slice(0, track.home.lastIndexOf('/')) : track.place
        actor.errand = false
        if (replay) actor.jobs.length = 0
        this.poses.set(id, pose)
        if (this.gateHolder === id) this.gateHolder = ''
        actor.transit = false
        actor.queue.length = 0
        actor.current = ''
        actor.elapsed = 0
        actor.node = pose.node
        actor.state = { phase: '준비 중', place, suited: pose.suited }
        model.object.visible = true
        model.object.position.set(pose.x, pose.y, pose.z)
        model.object.rotation.y = pose.yaw
        void model.setSuit(pose.suited)
        void model.setProp(workProp(pose.motion))
        model.setState(pose.motion)
        const duration = model.getMotion(pose.motion)?.clip.duration
        model.tick(reduced ? 0 : dt, duration ? pose.elapsed % duration : undefined)
        const action = pose.action
        if (action?.gate && (action.point || pose.elapsed >= 0.75)) this.openGates.add(action.gate)
        if (action?.place && this.office.world.items[action.place]?.capabilities.includes('gown')) {
          passages.set(action.place, { phase: action.phase, progress: pose.progress })
          this.lockHolders.set(action.place, id)
        }
        this.teamActivity.push({ actor: id, kind: 'ambient', place, motion: pose.motion })
        continue
      }
      if (reduced) {
        actor.held = job?.fabSession ? job : undefined
        this.poses.delete(id)
        const node = job?.spot ?? actor.home
        actor.transit = false
        if (!replay) model.object.visible = actor.resident || !!job || Date.now() < actor.speakingUntil
        if (this.nav.nodes[node]) model.object.position.set(...this.nav.nodes[node])
        model.object.rotation.y = job?.place
          ? MathUtils.degToRad(this.office.world.items[job.place].pose[3] +
              (this.office.world.items[job.place].workSpots.find(spot => job.spot === job.place + '/' + spot.id)?.yawDeg ?? 180))
          : actor.yaw
        void model.setSuit(!!job?.gowning)
        const holding = !!held && job === held
        const clip = holding && job?.place
          ? hasStationSeat(this.office.world.items[job.place].type) ? 'read_screen' : 'standing:read_screen'
          : job?.motion ?? (actor.desk ? 'typing' : 'idle')
        void model.setProp(workProp(clip))
        model.setState(clip)
        model.tick(0)
        actor.state = { motion: clip, phase: holding ? '후속 조회 대기' : job ? '작업' : '대기',
          place: job?.place ?? (actor.desk ? actor.home.split('/')[0] : undefined), suited: !!job?.gowning }
        actor.node = node
        actor.elapsed = 0
        actor.current = job?.id ?? ''
        queue.length = 0
        actor.jobs.length = 0
        continue
      }
      // Finish an existing coffee/shelf errand at its next waypoint and head back to the desk.
      if (actor.errand && (time !== undefined || native)) {
        actor.errand = false
        const edge = actor.elapsed && queue[0]?.node ? queue[0] : undefined
        queue.length = 0
        actor.elapsed = 0
        if (edge) queue.push(edge)
        const from = edge?.node ?? actor.node
        if (!native) queue.push(...this.walk(from, actor.home))
        actor.transit = !!edge && !!native
      }
      this.releasePreparation(id, actor, !native)
      if (this.wasReduced && actor.current) actor.jobs.push(actor.current)
      if (!actor.transit && !actor.current && actor.jobs.length && actor.elapsed === 0) queue.length = 0
      if (
        !queue.length &&
        !actor.resident && !actor.held &&
        Date.now() >= actor.speakingUntil &&
        !actor.jobs.length &&
        actor.node !== 'entrance/outside' &&
        this.nav.nodes['entrance/outside']
      ) {
        queue.push(...this.walkEntrance(actor.node, 'entrance/outside'))
        actor.transit = true
      }
      if (!queue.length && actor.held) {
        const held = this.assignments.get(actor.held.id) ?? actor.held
        while (actor.jobs.length && !this.assignments.get(actor.jobs[0])?.spot) actor.jobs.shift()
        const next = this.assignments.get(actor.jobs[0])
        if (next?.fabSession === held.fabSession) actor.held = undefined
        else if (next || now >= (held.returnAt ?? Infinity)) {
          actor.held = undefined
          queue.push(...this.walk(actor.node, actor.home, held.gowning))
          actor.transit = !!queue.length
        } else {
          const clip = held.place && hasStationSeat(this.office.world.items[held.place].type) ? 'read_screen' : 'standing:read_screen'
          actor.state = { phase: '후속 조회 대기', place: held.place ?? undefined, motion: clip, suited: true }
          model.setState(clip)
          void model.setProp(null)
          model.tick(dt)
          continue
        }
      }
      if (!queue.length && actor.node === 'entrance/outside' &&
          (actor.jobs.length || Date.now() < actor.speakingUntil)) {
        queue.push(...this.walkEntrance(actor.node, actor.home))
        if (queue.length) {
          actor.transit = true
          model.object.visible = true
        }
      }
      if (!queue.length && actor.jobs.length) {
        const job = this.assignments.get(actor.jobs.shift()!)
        if (job?.spot) this.plan(actor, job)
      }
      const action = queue[0]
      if (!action) {
        if (!actor.resident && Date.now() >= actor.speakingUntil && (actor.node === 'entrance/outside' || !this.nav.nodes['entrance/outside'])) {
          this.group.remove(model.object)
          model.dispose()
          this.actors.delete(id)
          continue
        }
        actor.state = { phase: '대기', place: actor.desk ? actor.home.split('/')[0] : undefined, suited: false }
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
      void model.setProp(workProp(action.clip))
      const duration = action.duration ?? model.getMotion(action.clip ?? '')?.clip.duration ?? 3
      let clip = action.clip
      if (action.phase === '작업 결과') {
        const outcome = this.assignments.get(actor.current)?.motion ?? 'idle'
        clip = action.seated && model.getMotion('seated:' + outcome) ? 'seated:' + outcome : outcome
      }
      actor.state.motion = action.point ? 'walk' : clip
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
        model.setState(clip ?? 'idle')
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
          actor.errand = false
          actor.current = ''
        }
        actor.elapsed = 0
      }
    }
    for (const [lock, holder] of this.lockHolders) {
      const pose = this.poses.get(holder)
      if ((pose && pose.action?.place !== lock) || (!pose && !this.actors.get(holder)?.queue.some(a => a.place === lock)))
        this.lockHolders.delete(lock)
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
