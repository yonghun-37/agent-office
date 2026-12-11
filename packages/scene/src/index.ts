import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { Bounds, Office, SceneSnapshot } from '@agent-office/world/scene'
import { officeObjectAction, officeObjectLabels } from './office-objects.js'
import { deriveNavigation, zoneOf, itemBounds } from '@agent-office/world/scene'
import { buildSite } from './site.js'
import { sceneLighting, type LightMode } from './lighting.js'
export type { LightMode } from './lighting.js'
import { recentBubble, WorkBubbles, type Bubble } from './bubbles.js'
export type { Bubble } from './bubbles.js'
import type { TeamActivity, TeamQuestion } from './team-activity.js'
export type { TeamActivity, TeamQuestion } from './team-activity.js'
import { People } from './people.js'
import { cameraExtent, clampTarget, pickedEntity } from './logic.js'

export interface SceneStatus {
  office: number
  fab: number
  running: number
  phase: string
  place?: string
  motion?: string
  suited?: boolean
  workLabel?: string
  teamActivity?: TeamActivity[]
}
export function createScene(
  host: HTMLElement,
  office: Office,
  onPick: (id: string) => void,
  onStatus: (s: SceneStatus) => void,
  onFailure: () => void,
  onBubble: (bubble: Bubble) => void = () => {},
  interactiveObjects = false,
  lightweight = false,
  previousResidents?: ReadonlySet<string>,
) {
  const renderer = new T.WebGLRenderer({ antialias: !lightweight, alpha: true })
  const canvas = renderer.domElement
  canvas.tabIndex = 0
  canvas.setAttribute('aria-label', '3D 현장. 방향키로 이동하고 Q와 E로 회전합니다.')
  host.append(canvas)
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 600)
  const controls = new OrbitControls(camera, canvas)
  controls.mouseButtons = { LEFT: T.MOUSE.PAN, MIDDLE: T.MOUSE.DOLLY, RIGHT: T.MOUSE.ROTATE }
  controls.zoomToCursor = true
  controls.minPolarAngle = T.MathUtils.degToRad(10)
  controls.maxPolarAngle = T.MathUtils.degToRad(70)
  controls.minZoom = 0.25
  controls.maxZoom = 24
  controls.enableDamping = false
  const scene = new T.Scene(),
    navigation = deriveNavigation(office),
    site = buildSite(scene, office, () => (renderer.shadowMap.needsUpdate = true), navigation),
    people = new People(office, site.badgeMaterial, site.monitors, site.theme, navigation, previousResidents)
  scene.traverse((part) => {
    if (part instanceof T.Mesh && part.material instanceof T.MeshStandardMaterial) {
      part.castShadow = !part.material.transparent
      part.receiveShadow = true
    }
  })
  const bubbles = new WorkBubbles(host, onBubble)
  scene.add(people.group)
  let replayTime: number | undefined
  let playbackRate = 0, playbackAnchor = 0, anchorTime = 0
  const questionClock = () => replayTime === undefined ? Date.now() : anchorTime + (performance.now() - playbackAnchor) * playbackRate
  const sky = new T.HemisphereLight('#ffffff', '#a4afa8', 1.9),
    sun = new T.DirectionalLight('#fff4db', 1.8)
  scene.add(sky, sun, sun.target)
  renderer.shadowMap.enabled = !lightweight
  renderer.shadowMap.type = T.PCFSoftShadowMap
  renderer.shadowMap.autoUpdate = false
  renderer.shadowMap.needsUpdate = true
  sun.castShadow = !lightweight
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.normalBias = 0.03
  sun.shadow.bias = -0.0004
  const ring = new T.Mesh(
    new T.RingGeometry(0.92, 1, 48),
    new T.MeshBasicMaterial({ color: '#9c4829', side: T.DoubleSide, depthWrite: false }),
  )
  ring.rotation.x = -Math.PI / 2
  ring.renderOrder = 3
  scene.add(ring)
  ring.visible = false
  const rooms = Object.values(office.world.rooms)
  const extent: Bounds = rooms.length
    ? [
        Math.min(...rooms.map((r) => r.bounds[0])),
        Math.min(...rooms.map((r) => r.bounds[1])),
        Math.max(...rooms.map((r) => r.bounds[2])),
        Math.max(...rooms.map((r) => r.bounds[3])),
      ]
    : [-8, -8, 8, 8]
  const span = Math.hypot(extent[2] - extent[0], extent[3] - extent[1]) + 8
  sun.target.position.set((extent[0] + extent[2]) / 2, 0, (extent[1] + extent[3]) / 2)
  sun.position.set(-22, 37, 19).setLength(span).add(sun.target.position)
  Object.assign(sun.shadow.camera, {
    left: -span / 2,
    right: span / 2,
    top: span / 2,
    bottom: -span / 2,
    near: 1,
    far: span * 2,
  })
  sun.shadow.camera.updateProjectionMatrix()
  const light = sceneLighting(
    scene,
    office,
    sky,
    sun,
    span,
    site,
    () => (renderer.shadowMap.needsUpdate = true),
  )
  let lightOverride: LightMode | undefined
  const front = (
    office.display.cameraPreset === 'iso'
      ? new T.Vector3(-1, 1.1, 1)
      : office.display.cameraPreset === 'top'
        ? new T.Vector3(0, 1, 0.176)
        : new T.Vector3(0, 0.94, 1.28)
  ).normalize()
  let bounds = extent
  let selected = '',
    following = false,
    first = true,
    dark = false,
    last = '',
    lastTime = 0
  let state: SceneSnapshot = { assignments: [], chat: [], lights: {} }
  let entries: Bubble[] = []
  let firstBubbles = true
  function syncSpeakers(initial = false) {
    const now = replayTime ?? Date.now()
    const present = replayTime === undefined
      ? undefined
      : new Set(state.assignments.filter(a => ['running', 'waiting'].includes(a.status)).map(a => a.actor))
    for (const b of entries) {
      if (b.job || !recentBubble(b.time, now)) continue
      if (present) present.add(b.actor)
      else people.speaker(b.actor, b.time, initial)
    }
    if (present) people.showReplayActors(present)
  }
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const object = (id: string) => {
    const actor = people.actors.get(id)
    return actor ? (actor.model.object.parent ? actor.model.object : undefined) : site.entities.get(id)
  }
  function size() {
    const w = host.clientWidth,
      h = host.clientHeight
    if (!w || !h) return
    renderer.setSize(w, h, false)
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5))
    const side = cameraExtent(bounds[2] - bounds[0], (bounds[3] - bounds[1]) * 0.62 + 3, w / h)
    camera.top = side / 2
    camera.bottom = -side / 2
    camera.right = (side * w) / h / 2
    camera.left = -camera.right
    camera.updateProjectionMatrix()
  }
  function frame(b: Bounds, elevation = 1) {
    bounds = b
    following = false
    camera.zoom = 1
    controls.target.set((b[0] + b[2]) / 2, elevation, (b[1] + b[3]) / 2)
    camera.position.copy(controls.target).addScaledVector(front, 150)
    size()
    controls.update()
  }
  frame(bounds)
  const observer = new ResizeObserver(size)
  observer.observe(host)
  const listeners = new AbortController(),
    opts = { signal: listeners.signal }
  canvas.addEventListener(
    'pointerdown',
    (e) => {
      controls.mouseButtons.LEFT = e.altKey ? T.MOUSE.ROTATE : T.MOUSE.PAN
    },
    { ...opts, capture: true },
  )
  let start: T.Vector2 | undefined,
    drag = false
  const ray = new T.Raycaster(),
    projected = new T.Vector3(),
    towardCamera = new T.Vector3(),
    pointer = new T.Vector2(),
    pickRoots = [...site.entities.values(), people.group]
  const actionBounds = new Map<T.Object3D, T.Box3>()
  if (interactiveObjects) {
    for (const [id, item] of Object.entries(office.world.items)) {
      const root = site.entities.get(id)
      if (!root || !officeObjectAction(item.type)) continue
      // The footprint is available before asynchronous instrument meshes finish loading.
      const [x, z, right, bottom] = itemBounds(item)
      const [sx, sy, sz] = item.scale ?? [1, 1, 1]
      const margin = Math.max(sx, sz)
      actionBounds.set(root, new T.Box3(
        new T.Vector3(x - margin, item.pose[1] - sy, z - margin),
        new T.Vector3(right + margin, item.pose[1] + 5 * sy, bottom + margin),
      ).union(new T.Box3().setFromObject(root)))
    }
  }
  const outline = new T.Box3Helper(new T.Box3(), new T.Color('#d98248'))
  outline.visible = false
  scene.add(outline)
  let hovered = '', pointerOver = false, hoverDirty = false, lastPick = 0

  function aimPointer(x: number, y: number) {
    const r = canvas.getBoundingClientRect()
    pointer.set(((x - r.left) / r.width) * 2 - 1, 1 - ((y - r.top) / r.height) * 2)
  }
  const actorCenter = new T.Vector3()
  function nearPeople() {
    ray.setFromCamera(pointer, camera)
    const near: T.Object3D[] = []
    for (const actor of people.actors.values()) {
      const body = actor.model.object
      if (!body.parent || !body.visible) continue
      actorCenter.copy(body.position)
      actorCenter.y += 1.1
      if (ray.ray.distanceSqToPoint(actorCenter) <= 1.55 ** 2) near.push(body)
    }
    return near
  }
  function pick(hover: boolean, nearby: T.Object3D[] = []) {
    ray.setFromCamera(pointer, camera)
    let roots = pickRoots
    if (hover) {
      let nearInteractive = false
      roots = pickRoots.filter((root) => {
        if (root === people.group) return false
        const action = actionBounds.get(root)
        const bounds = action ?? site.housingBounds.get(root)
        if (!bounds) return true
        if (!ray.ray.intersectsBox(bounds)) return false
        if (action || (office.display.housingCutaway ?? 'working') === 'working') nearInteractive = true
        return true
      })
      if (!nearInteractive && !nearby.length) return ''
      roots.push(...nearby)
    }
    const hit = ray.intersectObjects(roots, true)[0]
    return hit ? pickedEntity(hit.object) ?? '' : ''
  }
  function showHover(id: string) {
    const action = interactiveObjects && officeObjectAction(office.world.items[id]?.type)
    const title = action ? officeObjectLabels[action] : people.tooltip(id)
    if (canvas.title !== title) {
      if (title) canvas.title = title
      else canvas.removeAttribute('title')
    }
    if (hovered === id) return
    hovered = id
    canvas.style.cursor = action ? 'pointer' : ''
    outline.visible = !!action
    const root = action && site.entities.get(id)
    if (root) outline.box.setFromObject(root).expandByScalar(0.035)
  }
  function clearHover() {
    showHover('')
    pointerOver = hoverDirty = false
  }
  canvas.addEventListener('pointerleave', clearHover, opts)
  controls.addEventListener('change', () => { hoverDirty = pointerOver })
  canvas.addEventListener(
    'pointerdown',
    (e) => {
      clearHover()
      if (start || e.button !== 0) {
        drag = true
        return
      }
      start = new T.Vector2(e.clientX, e.clientY)
      drag = false
      following = false
    },
    opts,
  )
  controls.addEventListener('start', () => {
    following = false
  })
  canvas.addEventListener(
    'pointermove',
    (e) => {
      if (start && Math.hypot(start.x - e.clientX, start.y - e.clientY) > 5) drag = true
      if (!e.buttons && e.pointerType !== 'touch') {
        aimPointer(e.clientX, e.clientY)
        pointerOver = hoverDirty = true
      }
    },
    opts,
  )
  canvas.addEventListener(
    'pointercancel',
    () => {
      start = undefined
      drag = true
    },
    opts,
  )
  canvas.addEventListener(
    'pointerup',
    (e) => {
      if (start && !drag && e.button === 0) {
        aimPointer(e.clientX, e.clientY)
        const id = pick(false)
        if (id || selected.startsWith('agent/')) onPick(id)
      }
      start = undefined
    },
    opts,
  )
  const zoom = (factor: number) => {
    camera.zoom = clampTarget(camera.zoom * factor, controls.minZoom, controls.maxZoom)
    camera.updateProjectionMatrix()
  }
  canvas.addEventListener(
    'keydown',
    (e) => {
      following = false
      const offset = camera.position.clone().sub(controls.target)
      if (['q', 'e'].includes(e.key))
        offset.applyAxisAngle(new T.Vector3(0, 1, 0), e.key === 'q' ? -0.25 : 0.25)
      else if (e.key === '+' || e.key === '=') zoom(1.25)
      else if (e.key === '-') zoom(0.8)
      else if (e.key.startsWith('Arrow')) {
        const forward = offset.clone().setY(0).normalize(),
          right = forward.clone().cross(new T.Vector3(0, -1, 0))
        controls.target.addScaledVector(
          e.key === 'ArrowLeft' || e.key === 'ArrowRight' ? right : forward,
          ['ArrowLeft', 'ArrowUp'].includes(e.key) ? -1 : 1,
        )
      } else return
      camera.position.copy(controls.target).add(offset)
      controls.update()
      e.preventDefault()
    },
    opts,
  )
  function focus(id: string) {
    const region = office.world.rooms[id]?.bounds ?? office.world.bays[id]?.bounds
    if (region) {
      frame(region)
      return
    }
    const target = object(id)
    if (!target) return
    const { x, z } = target.position
    const radius = people.actors.has(id) ? 3.2 : 5.6
    frame(
      [x - radius, z - radius, x + radius, z + radius],
      target.position.y + (id.startsWith('oht-') ? -0.7 : 1),
    )
    following = id === selected && (people.actors.has(id) || id.startsWith('oht-'))
  }
  canvas.addEventListener(
    'webglcontextlost',
    (e) => {
      e.preventDefault()
      renderer.setAnimationLoop(null)
      onFailure()
    },
    opts,
  )
  const fabPlaces = Object.entries(office.world.items).filter(([, item]) => zoneOf(office, item.room) === 'cleanroom').map(([id]) => id)
  const attending = (id: string) => people.attending(id)
  const focusedHousing = (id: string) =>
    id === selected || id === hovered || state.lights[id] === 'run' || people.workingPlaces.has(id)
  renderer.setAnimationLoop((time) => {
    if (!host.clientWidth || !host.clientHeight) {
      lastTime = time
      return
    }
    const dt = replayTime !== undefined ? 0 : Math.min(0.25, (time - (lastTime || time)) / 1000)
    lastTime = time
    const stationary = reduced.matches || replayTime !== undefined
    const passages = people.update(dt, stationary, replayTime !== undefined, questionClock(), reduced.matches)
    for (const [id, gate] of site.gates) gate.update(people.openGates.has(id), dt, stationary)
    for (const [id, lock] of site.locks) {
      const passage = passages.get(id)
      lock.update(passage?.phase ?? 'office', passage?.progress ?? 0, replayTime ?? time, stationary)
    }
    site.monitors.update(replayTime ?? time, reduced.matches)
    site.update(dt, stationary, state.lights, attending)
    const entity = object(selected)
    ring.visible = !!entity
    if (entity) {
      ring.position.copy(entity.position)
      ring.position.y += 0.09
      ring.scale.setScalar(people.actors.has(selected) || selected.startsWith('oht-') ? 1 : 2.3)
      if (following) {
        const diff = new T.Vector3(
          entity.position.x - controls.target.x,
          0,
          entity.position.z - controls.target.z,
        )
        controls.target.add(diff)
        camera.position.add(diff)
      }
    }
    for (const [axis, min, max] of [
      ['x', extent[0], extent[2]],
      ['z', extent[1], extent[3]],
      ['y', 0, 6],
    ] as const) {
      const pos = clampTarget(controls.target[axis], min, max)
      camera.position[axis] += pos - controls.target[axis]
      controls.target[axis] = pos
    }
    light(
      lightOverride ?? (office.display.nightFollowsTheme && dark ? 'night' : office.display.lighting.mode),
      time,
      dt,
      stationary,
      replayTime,
    )
    for (const actor of people.actors.values()) site.cleanroom.set(actor.model.object, actor.state.suited)
    const actors = [...people.actors.values()].filter((actor) => actor.model.object.parent && (actor.resident || actor.model.object.visible)),
      fab = actors.filter((a) => a.state.suited).length
    const status = {
      office: actors.length - fab,
      fab,
      running: fabPlaces.filter(id => state.lights[id] === 'run').length,
      phase:
        selected === 'entrance'
          ? (actors.find((actor) => actor.model.object.visible && actor.state.place === 'entrance')?.state
              .phase ?? '닫힘')
          : '',
      ...people.actors.get(selected)?.state,
      workLabel: people.workLabel(selected),
      teamActivity: people.teamActivity,
    }
    const key = JSON.stringify(status)
    if (key !== last) {
      last = key
      onStatus({ ...status, teamActivity: [...people.teamActivity] })
    }
    controls.update()
    if (pointerOver && time - lastPick >= 100) {
      const nearby = nearPeople()
      if (hoverDirty || nearby.length || people.actors.has(hovered)) {
        showHover(pick(true, nearby))
        hoverDirty = false
      }
      lastPick = time
    }
    site.updateHousing(towardCamera.subVectors(camera.position, controls.target).normalize(), focusedHousing)
    if (entity) {
      projected.copy(entity.position)
      projected.y += 2.2
      projected.project(camera)
      host.parentElement?.style.setProperty(
        '--label-x',
        (1 + projected.x) * 0.5 * host.clientWidth + 18 + 'px',
      )
      host.parentElement?.style.setProperty(
        '--label-y',
        (1 - projected.y) * 0.5 * host.clientHeight + (people.actors.has(selected) ? 18 : -32) + 'px',
      )
    }
    bubbles.update(people, camera, replayTime)
    renderer.render(scene, camera)
  })
  return {
    setPlaybackRate(rate: number) {
      if (playbackRate === rate) return
      anchorTime = questionClock()
      playbackAnchor = performance.now()
      playbackRate = rate
    },
    setTeamQuestion(question?: TeamQuestion) { people.setTeamQuestion(question) },
    setBubbles(next: Bubble[]) {
      entries = next
      bubbles.sync(entries)
      syncSpeakers(firstBubbles)
      firstBubbles = false
    },
    setState(s: SceneSnapshot, at?: number) {
      replayTime = at
      playbackAnchor = performance.now()
      anchorTime = at ?? 0
      state = s
      site.monitors.setAssignments(s.assignments)
      people.sync(s.assignments, first && at === undefined, at !== undefined)
      if (at !== undefined) syncSpeakers()
      first = false
    },
    filterPart(id: string) {
      const part = office.parts?.find((p) => p.id === id)
      people.filterMembers(part?.memberIds)
      site.filterPart(part)
      const area = part && office.world.rooms[part.areaId]
      if (area) frame(area.bounds)
      else if (!part) frame(extent)
    },
    previewWork(snapshot: SceneSnapshot) {
      this.setState(snapshot)
      const job = snapshot.assignments[0]
      if (!job?.spot) return
      // Start at the work spot, as in replay. Subsequent frames play the normal work or tour.
      people.update(0, true)
      selected = job.actor
      focus(job.actor)
    },
    select(id: string) {
      selected = id
      following = false
    },
    setLighting(mode: LightMode | undefined) {
      lightOverride = mode
    },
    setDark(value: boolean) {
      dark = value
    },
    focus,
    focusFab() {
      const floors = Object.values(office.world.rooms).filter(room => room.kind === 'cleanroom' && !room.parent)
      if (floors.length) frame([
        Math.min(...floors.map(r => r.bounds[0])), Math.min(...floors.map(r => r.bounds[1])),
        Math.max(...floors.map(r => r.bounds[2])), Math.max(...floors.map(r => r.bounds[3])),
      ])
    },
    zoom,
    dispose() {
      observer.disconnect()
      listeners.abort()
      controls.dispose()
      outline.dispose()
      renderer.setAnimationLoop(null)
      bubbles.dispose()
      people.dispose()
      site.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
      canvas.remove()
    },
  }
}
export type SiteView = ReturnType<typeof createScene>
