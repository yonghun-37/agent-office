<script lang="ts">
  import { officeThemeView } from './office-theme.svelte'
  import { apiUrl } from "./operations/routes"
  import { onMount, untrack } from 'svelte'
  import { assignPartDesks, catalogOffice } from '@agent-office/world/layout'
  import { partTeamMembers } from '@agent-office/world/part-team'
  import LayoutWizard from './LayoutWizard.svelte'
  import BayLayoutPreview from './BayLayoutPreview.svelte'
  import {
    itemBounds, matches, motionCards,
    seasonalEntry, seasonalTemplates,
    zoneOf,
    type Bounds,
    type Item,
    type Office,
    type Point,
  } from '@agent-office/world/scene'
  import {
    LayoutHistory,
    scaleSeasonalItem,
    optionalEquipmentTemplates,
    nearbyPlacement,
    duplicateItems,
    moveItems,
    canMoveRoom,
    moveRoom,
    moveWindow,
    placeItems,
    repairOfficeWindows,
    repairShowerGates,
    requireFabContact,
    removeItems,
    removeWindow,
    addSpace,
    duplicateSpace,
    removeSpace,
    renameSpace,
    podResizeLimit,
    resizeSpace,
    resizeConflict,
    restoreAutomaticPod,
    spaceKinds,
    spaceList,
    type SpaceKind,
    rotateItems,
    snap,
  } from '@agent-office/world/decor'
  import { createPlanEditor, planThumbnail } from '@agent-office/scene/plan-editor'
  import type { EditorView } from '@agent-office/scene/editor'

  let {
    office,
    writable,
    saveOffice,
    saveTeams,
    openWizard = false,
    motionCardId = null,
  }: {
    openWizard?: boolean
    motionCardId?: string | null
    office: Office
    writable: boolean
    saveOffice: (value: Office) => Promise<unknown>
    saveTeams: (value: Office, partIds: string[]) => Promise<Office>
  } = $props()
  const initial = untrack(() => office)
  let base = $state.raw(initial)
  let history = new LayoutHistory(initial)
  let draft = $state.raw(initial)
  const themedOffice = officeThemeView(() => draft)
  const pendingTeams = new WeakMap<Office, string[]>()
  let createTeam = $state(true)
  let selected = $state<string[]>([])
  const motionCard = untrack(() => motionCards.find(card => card.id === motionCardId))
  const cardGroup = '동작 카드용'
  let group = $state(motionCard && motionCard.id !== 'query' ? cardGroup : '사무 가구'),
    query = $state(''),
    armed = $state('')
  let room = $state(
      (motionCard ? Object.entries(initial.world.rooms).find(([id, room]) =>
        !room.parent && zoneOf(initial, id) === motionCard.zone)?.[0] :
        Object.hasOwn(initial.world.rooms, 'office') ? 'office' : undefined) ??
        (Object.keys(initial.world.rooms)[0] ?? ''),
    ),
    mode = $state<'items' | 'walls' | 'windows'>('items'),
    plan = $state(true)
  let layoutTool = $state<'preset' | 'oht' | 'wizard' | undefined>(untrack(()=>openWizard && writable ? 'wizard' : undefined))
  let kind = $state<SpaceKind>('meeting')
  let spaces = $derived(spaceList(draft))
  let activeSpace = $derived(spaces.find((s) => s.id === room))
  let warning = $state<{ message: string; fixLabel?: string; fix?: () => void }>()
  let renaming = $state(''),
    label = $state('')
  let siteHost: HTMLDivElement, stage: HTMLDivElement
  let nameField = $state<HTMLInputElement>()
  let view = $state.raw<EditorView>(),
    cameraVersion = $state(0)
  let failed = $state(false),
    error = $state(''),
    saved = $state(false),
    saving = $state(false)
  let templates = $state.raw<Office>(initial),
    thumbnails = $state<Record<string, string>>({})
  let hover = $state<{ point: Point; client: Point; error?: string; boxes: Bounds[] }>(),
    boundsPreview = $state<Bounds>()
  let roomPreview = $state.raw<Office>()
  let roomBounds = $derived(boundsPreview ?? activeSpace?.bounds)
  const groups = ['사무 가구', '마스코트', '시즌 장식', 'PKG', 'HBM', '테스트·신뢰성', '계측', '분석']
  const names: Record<string, string> = {
    meetingTable: '회의 테이블',
    screen: '회의용 화면',
    sofa: '소파',
    tea: '티 바',
    coffeeTable: '커피 테이블',
    chartBoard: '차트 보드',
    wallClock: '벽시계',
    waferPrint: '웨이퍼 포스터',
    binderBookcase: '바인더 책장',
    fileCabinet: '서류함',
    serverRack: '서버 랙',
    pinPartition: '게시판 파티션',
    officeCopier: '복합기',
    recycleBins: '분리수거함',
    vendingMachine: '자판기',
    floorLamp: '플로어 램프',
    loungeChair: '라운지 의자',
    staffLockers: '사물함',
    waterPurifier: '정수기',
    coatRack: '옷걸이',
    umbrellaStand: '우산꽂이',
    tallPalm: '야자 화분',
    plant: '화분',
    workstation: '워크스테이션',
    officeChair: '사무용 의자',
    desk: '책상',
  }
  function category(i: Item) {
    if (i.tags.includes('mascot')) return '마스코트'
    if (seasonalEntry(i)) return '시즌 장식'
    if (i.tags.includes('metrology')) return '계측'
    if (i.type.startsWith('pkg-')) return 'PKG'
    if (i.type.startsWith('hbm-')) return 'HBM'
    if (i.type.startsWith('rt-')) return '테스트·신뢰성'
    return i.tags.includes('analysis') || i.type === 'stocker' ? '분석' : '사무 가구'
  }
  let catalog = $derived.by(() => {
    const entries = new Map<string, Item>()
    for (const source of [templates, draft, catalogOffice]) {
      for (const i of Object.values(source.world.items)) {
        if (
          entries.has(i.type) ||
          i.gateFor ||
          i.type === 'stocker' ||
          i.type === 'queryTool'
        )
          continue
        const zone = zoneOf(source, i.room)
        const roomId =
          draft.world.rooms[i.room] && zoneOf(draft, i.room) === zone
            ? i.room
            : Object.keys(draft.world.rooms).find((key) => zoneOf(draft, key) === zone)
        if (roomId) entries.set(i.type, { ...i, room: roomId, label: names[i.type] ?? i.label })
      }
    }
    const cleanroom = Object.keys(draft.world.rooms).find((id) => draft.world.rooms[id].kind === 'cleanroom')
    if (cleanroom) {
      for (const item of optionalEquipmentTemplates(cleanroom)) {
        if (!entries.has(item.type)) entries.set(item.type, item)
      }
    }
    const officeRoom = Object.keys(draft.world.rooms).find(id => zoneOf(draft, id) === 'office')
    if (officeRoom) for (const item of seasonalTemplates(officeRoom)) {
      if (item.type.endsWith('-statue')) item.tags.push('mascot')
      entries.set(item.type, item)
    }
    return entries
  })
  function matchesCard(item: Item) {
    if (!motionCard || !item.workSpots.length || zoneOf(draft, item.room) !== motionCard.zone) return false
    if (motionCard.id === 'desk') return ['desk', 'workstation'].includes(item.type)
    if (motionCard.id === 'meeting') return item.type === 'meetingTable'
    return motionCard.selectors.some(selector => matches('', item, selector))
  }
  let visible = $derived(
    [...catalog.values()].filter(
      (i) =>
        (group === cardGroup ? matchesCard(i) : category(i) === group || (group === '시즌 장식' && seasonalEntry(i))) && (i.label + ' ' + i.type).toLowerCase().includes(query.trim().toLowerCase()),
    ),
  )
  let selectedItem = $derived(selected.length === 1 && draft.world.items[selected[0]])
  let windowId = $state('')
  let windowShift = $state<Point>([0, 0])
  let windowWalls = $derived(Object.entries(draft.world.walls).filter(([, wall]) => wall.kind === 'window'))
  let selectedWindow = $derived(draft.world.walls[windowId])
  const windowLabel = (wall: Office['world']['walls'][string]) =>
    draft.world.rooms[wall.room].label + ' · X ' + metres((wall.from[0] + wall.to[0]) / 2) +
      ' · Z ' + metres((wall.from[1] + wall.to[1]) / 2) + ' m'
  let windowRepair = $derived(mode === 'windows' ? repairOfficeWindows(draft) : undefined)
  function editWindows() {
    mode = 'windows'
    armed = ''
    selected = []
    if (!draft.world.rooms[room] || zoneOf(draft, room) !== 'office')
      room = Object.keys(draft.world.rooms).find(id => !draft.world.rooms[id].parent && zoneOf(draft, id) === 'office') ?? room
    focus()
  }
  function deleteWindow() {
    if (selectedWindow) change(() => removeWindow(draft, windowId))
  }
  let missingPassage = $derived(
    Object.values(draft.world.rooms).some((r) => !r.parent && r.kind === 'cleanroom') &&
      Object.values(draft.world.rooms).some((r) => !r.parent && r.kind !== 'cleanroom') &&
      !Object.values(draft.world.items).some((i) => i.capabilities.includes('gown')),
  )
  let gateRepair = $derived(repairShowerGates(draft, undefined, { restoreOmitted: true }))
  function repairGates() {
    if (gateRepair.added.length) change(() => gateRepair.office)
  }
  let dirty = $derived(draft !== base)
  let canUndo = $derived.by(() => {
    void draft
    return history.canUndo
  })
  let canRedo = $derived.by(() => {
    void draft
    return history.canRedo
  })
  let editEnabled = $derived(writable && !saving)
  let showMoveHandle = $derived(editEnabled && mode !== 'windows' && !armed &&
    (mode === 'walls' || !selected.length) && canMoveRoom(draft, room))

  $effect(() => {
    const next = office
    if (untrack(() => next !== base && draft === base)) reset(next)
  })
  function reset(next: Office) {
    cancelDrag()
    base = next
    history = new LayoutHistory(next)
    draft = next
    warning = undefined
    if (!spaceList(next).some((s) => s.id === room)) room = spaceList(next)[0]?.id ?? ''
    selected = selected.filter((id) => next.world.items[id])
  }
  onMount(() => {
    const abort = new AbortController()
    fetch(apiUrl('office/defaults'), { signal: abort.signal })
      .then(async (r) => {
        if (r.ok) templates = await r.json()
      })
      .catch(() => {})
    setView(true)
    const theme = new MutationObserver(() => view?.invalidate())
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => {
      viewTicket++
      abort.abort()
      theme.disconnect()
      view?.dispose()
    }
  })
  $effect(() => {
    const world = plan ? draft : themedOffice()
    if (world) view?.setWorld(roomPreview ? { ...world, world: roomPreview.world } : world)
  })
  let highlighted = $derived(Object.keys(draft.world.items).filter(id => {
    const owner = draft.world.items[id].gateFor
    return selected.includes(id) || (!!owner && selected.includes(owner))
  }))
  $effect(() => view?.highlight(highlighted, hover?.boxes, !!hover?.error))
  $effect(() => {
    const v = view,
      rows = visible
    if (!v) return
    let cancelled = false,
      timer: ReturnType<typeof setTimeout>
    // Capture catalog images from the authored objects after their GLBs attach.
    let index = 0
    function tick() {
      if (cancelled || index >= rows.length) return
      const i = rows[index++]
      if (!seasonalEntry(i) && !untrack(() => thumbnails[i.type])) {
        thumbnails[i.type] = v!.thumbnail(i.type) ?? planThumbnail(i)
      }
      timer = setTimeout(tick, 40)
    }
    timer = setTimeout(tick, 450)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  })
  let viewTicket = 0
  async function setView(flat: boolean) {
    if (view && flat === plan) return
    const ticket = ++viewTicket
    plan = flat
    failed = false
    view?.dispose()
    view = undefined
    thumbnails = {}
    try {
      const create = flat ? createPlanEditor : (await import('@agent-office/scene/editor')).createEditorView
      if (ticket !== viewTicket) return
      view = create(
        siteHost,
        () => cameraVersion++,
        () => (failed = true),
      )
      const world = flat ? draft : themedOffice()
      if (world) view.setWorld(world)
      focus()
    } catch {
      if (ticket === viewTicket) failed = true
    }
  }
  function focus(region = room) {
    const b = spaceList(draft).find((s) => s.id === region)?.bounds
    if (b) view?.frame(b, plan)
  }
  function setGroup(g: string) {
    group = g
    armed = ''
    query = ''
    mode = 'items'
    const zone = g === cardGroup ? motionCard?.zone : [groups[0], '마스코트', '시즌 장식'].includes(g) ? 'office' : 'cleanroom'
    const tag = ({ PKG: 'pkg', HBM: 'hbm', '테스트·신뢰성': 'reltest', 계측: 'metrology' } as Record<string, string>)[g]
    const matchingBays = tag ? Object.entries(draft.world.bays).filter(([id, bay]) => id === tag || bay.tags?.includes(tag)) : []
    const bay = matchingBays.find(([id, bay]) => id === room || bay.room === room) ?? matchingBays[0]
    room = bay?.[1].room ?? Object.keys(draft.world.rooms).find(
      id => !draft.world.rooms[id].parent && zoneOf(draft, id) === zone,
    ) ?? room
    focus(bay?.[0] ?? room)
  }
  function sync() {
    draft = history.current
    warning = undefined
    if (!spaceList(draft).some((s) => s.id === room)) room = spaceList(draft)[0]?.id ?? ''
    selected = selected.filter((id) => draft.world.items[id])
    saved = false
    hover = undefined
    error = ''
  }
  function change(fn: () => Office, teamParts?: string[]) {
    if (!editEnabled) return
    try {
      const next = fn()
      if (next === draft) {
        error = ''
        return
      }
      const teams = teamParts ?? pendingTeams.get(draft) ?? []
      pendingTeams.set(next, teams.filter(id => next.parts.some(p => p.id === id)))
      history.apply(next)
      sync()
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    }
  }
  function undo() {
    if (editEnabled) {
      history.undo()
      sync()
    }
  }
  function redo() {
    if (editEnabled) {
      history.redo()
      sync()
    }
  }
  function createSpace(duplicate = false) {
    const teams = [...(pendingTeams.get(draft) ?? [])]
    change(() => {
      const result = duplicate ? duplicateSpace(draft, room) : addSpace(draft, kind, room, templates)
      room = result.id
      mode = 'walls'
      armed = ''
      selected = []
      if (!duplicate && kind === 'work' && createTeam) {
        const part = result.office.parts.find(p => p.areaId === result.id)!
        part.memberIds = partTeamMembers(part).map(member => 'agent/' + member.id)
        part.leadAgent = part.memberIds[0]
        teams.push(part.id)
        return assignPartDesks(result.office, 'reconcile')
      }
      return result.office
    }, teams)
    focus()
  }
  function deleteSpace() {
    change(() => removeSpace(draft, room))
    focus()
  }
  function podLimitMessage(office: Office, id: string, bounds: Bounds) {
    const limit = podResizeLimit(office, id, bounds)
    return limit ? `파트 영역은 최소 ${metres(limit.width)}×${metres(limit.depth)} m 이상이어야 합니다` : ''
  }
  function resize(bounds: Bounds) {
    const before = draft,
      id = room
    change(() => resizeSpace(draft, id, bounds))
    if (draft === before) return
    const issue = resizeConflict(before, draft, id)
    const minimum = podLimitMessage(before, id, bounds)
    if (issue)
      warning = {
        message: [minimum, issue.message].filter(Boolean).join(' · '),
        fixLabel: '겹친 경계 맞추기',
        fix: () => {
          change(() => resizeSpace(before, id, issue.bounds))
        },
      }
    else if (minimum) warning = { message: minimum }
  }
  function rotate(direction: number) {
    const increment = selected.some(id => draft.world.items[id].capabilities.includes('gown')) ? 15 : 90
    if (selected.length) change(() => rotateItems(draft, selected, direction * increment))
  }
  function remove() {
    if (selected.length) change(() => removeItems(draft, selected))
  }
  function copy() {
    if (selected.length)
      change(() => {
        const result = duplicateItems(draft, selected)
        selected = result.ids
        return result.office
      })
  }
  function keys(e: KeyboardEvent) {
    if (
      e.defaultPrevented || layoutTool ||
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLSelectElement ||
      e.target instanceof HTMLTextAreaElement
    )
      return
    if (e.key === 'Escape') {
      armed = ''
      hover = undefined
      cancelDrag()
      return
    }
    if (!editEnabled || drag) return
    const mod = e.metaKey || e.ctrlKey,
      key = e.key.toLowerCase()
    if (mode === 'walls' && mod && key === 'd' && activeSpace?.kind !== 'fab-group') createSpace(true)
    else if (mode === 'walls' && (key === 'delete' || key === 'backspace') && activeSpace?.kind !== 'fab-group') deleteSpace()
    else if (mod && key === 'z') e.shiftKey ? redo() : undo()
    else if (mod && key === 'y') redo()
    else if (!mod && showMoveHandle && key.startsWith('arrow') && stage?.contains(e.target as Node)) {
      const step = e.shiftKey ? 1 : 0.25
      change(() => moveRoom(draft, room,
        key === 'arrowleft' ? -step : key === 'arrowright' ? step : 0,
        key === 'arrowup' ? -step : key === 'arrowdown' ? step : 0))
    }
    else if (mode === 'windows') {
      if (!selectedWindow) return
      if (key === 'delete' || key === 'backspace') deleteWindow()
      else if (key.startsWith('arrow') && stage.contains(e.target as Node)) {
        const step = e.shiftKey ? 1 : 0.25
        change(() => moveWindow(draft, windowId,
          key === 'arrowleft' ? -step : key === 'arrowright' ? step : 0,
          key === 'arrowup' ? -step : key === 'arrowdown' ? step : 0))
      } else return
    }
    else if (mod && key === 'd') copy()
    else if (!mod && key === 'r') rotate(e.shiftKey ? -1 : 1)
    else if (key === 'delete' || key === 'backspace') remove()
    else return
    e.preventDefault()
  }
  async function save() {
    if (!editEnabled || !dirty) return
    saving = true
    error = ''
    try {
      const next = draft
      requireFabContact(next)
      const teamIds = pendingTeams.get(next) ?? []
      if (teamIds.length) {
        const names = next.parts.filter(p => teamIds.includes(p.id)).map(p => p.name)
        if (!confirm(names.join(', ') + '에 리더를 포함한 기본 팀을 만드시겠습니까? 에이전트 파일 ' +
          teamIds.length * 5 + '개와 배치를 함께 저장합니다.')) return
        reset(await saveTeams(next, teamIds))
      } else {
        await saveOffice(next)
        reset(next)
      }
      saved = true
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    } finally {
      saving = false
    }
  }
  function choose(id: string, multi: boolean) {
    if (!id || !draft.world.items[id]) {
      if (!multi) selected = []
      return
    }
    selected = multi ? (selected.includes(id) ? selected.filter((v) => v !== id) : [...selected, id]) : [id]
    error = ''
    saved = false
  }
  function place(type: string, p: Point, free: boolean) {
    const t = catalog.get(type)
    if (!t) return
    const drop = (dx: number, dz: number) => placeItems(draft, t, p[0] + dx, p[1] + dz, free)
    const apply = (result: ReturnType<typeof drop>) => {
      selected = result.ids
      armed = ''
      return result.office
    }
    change(() => apply(drop(0, 0)))
    if (error) {
      warning = {
        message: error,
        fixLabel: '가까운 빈 곳에 배치',
        fix: () => {
          change(() => apply(nearbyPlacement(drop)))
        },
      }
      error = ''
    }
  }
  type Drag = {
    id: number
    start: Point
    pixel: Point
    moving: boolean
    kind: 'place' | 'move' | 'resize' | 'window' | 'room'
    ids: string[]
    edges: number[]
    offset?: Point
  }
  let drag: Drag | undefined
  let floorPick: { pointer: number; pixel: Point; room: string } | undefined
  function cancelDrag() {
    if (drag && stage.hasPointerCapture(drag.id)) stage.releasePointerCapture(drag.id)
    drag = undefined
    floorPick = undefined
    roomPreview = undefined
    windowShift = [0, 0]
    boundsPreview = undefined
    hover = undefined
  }
  function pointerDown(e: PointerEvent) {
    if (e.button || drag || !view || !editEnabled || (e.target as Element).closest('input') || renaming) return
    const button = (e.target as Element).closest('button')
    const window = button?.dataset.window
    const moveArea = button?.hasAttribute('data-move-room')
    if (button && !button.dataset.edges && !window && !moveArea) return
    const start = view.ground(e.clientX, e.clientY)
    if (!start) return
    const id = !moveArea && mode !== 'windows' ? view.pick(e.clientX, e.clientY) : undefined
    const edges = (e.target as Element)
      .closest('[data-edges]')
      ?.getAttribute('data-edges')
      ?.split(',')
      .map(Number)
    const item = mode === 'items' && id && draft.world.items[id] ? id : undefined
    if (!window && !edges && !moveArea && !armed && !item) {
      if (mode === 'windows') return
      const floor = id && canMoveRoom(draft, id) ? id : floorAt(start)?.id
      if (floor) floorPick = { pointer: e.pointerId, pixel: [e.clientX, e.clientY], room: floor }
      return
    }
    if (window) windowId = window
    if (!edges && !armed && item && (e.shiftKey || !selected.includes(item))) choose(item, e.shiftKey)
    const kind = moveArea ? 'room' : window ? 'window' : edges ? 'resize' : armed ? 'place' : 'move'
    drag = {
      id: e.pointerId,
      start,
      pixel: [e.clientX, e.clientY],
      moving: false,
      kind,
      edges: edges ?? [],
      ids: [...selected],
    }
    stage.setPointerCapture(e.pointerId)
    const focusTarget = moveArea ? button! : stage
    focusTarget.focus({ preventScroll: true })
    e.preventDefault()
    e.stopPropagation()
  }
  function floorAt([x, z]: Point) {
    const size = ({ bounds: [l, n, r, s] }: { bounds: Bounds }) => (r - l) * (s - n)
    return spaces.filter(({ id, kind, bounds: [l, n, r, s] }) =>
      kind !== 'fab-group' && canMoveRoom(draft, id) && x >= l && x <= r && z >= n && z <= s)
      .sort((a, b) => size(a) - size(b))[0]
  }
  function selectRoom(id: string) {
    cancelDrag()
    room = id
    selected = []
    armed = ''
    hover = undefined
  }
  function proposed(d: Drag, p: Point, free: boolean) {
    const b: Bounds = [...activeSpace!.bounds]
    for (const edge of d.edges) b[edge] = snap(b[edge] + p[edge % 2] - d.start[edge % 2], free)
    return b
  }
  function preview(e: MouseEvent, type = armed) {
    const p = view?.ground(e.clientX, e.clientY)
    if (!p) return
    const d = drag,
      rect = stage.getBoundingClientRect()
    let point: Point = [snap(p[0], e.altKey), snap(p[1], e.altKey)]
    let boxes: Bounds[] = [],
      reason = ''
    try {
      if (d?.kind === 'window') {
        windowShift = [snap(p[0] - d.start[0], e.altKey), snap(p[1] - d.start[1], e.altKey)]
        return
      } else if (d?.kind === 'resize') {
        boundsPreview = proposed(d, p, e.altKey)
        roomPreview = undefined
        const resized = resizeSpace(draft, room, boundsPreview, { preview: true })
        if (typeof draft.world.rooms[room]?.podSeats === 'number' || activeSpace?.kind === 'cleanroom') {
          reason = podLimitMessage(draft, room, boundsPreview)
          boundsPreview = resized.world.rooms[room].bounds
          roomPreview = resized
        }
      } else if (d?.kind === 'room') {
        const dx = snap(p[0] - d.start[0], false), dz = snap(p[1] - d.start[1], false)
        if (d.offset?.[0] === dx && d.offset[1] === dz) return
        d.offset = [dx, dz]
        const [l, n, r, s] = activeSpace!.bounds
        boundsPreview = [l + dx, n + dz, r + dx, s + dz]
        boxes = [boundsPreview]
        roomPreview = undefined
        roomPreview = moveRoom(draft, room, dx, dz, { preview: true })
      } else if (d?.kind === 'move' && d.ids.length) {
        const item = draft.world.items[d.ids[0]],
          dx = p[0] - d.start[0],
          dz = p[1] - d.start[1]
        const sx = snap(item.pose[0] + dx, e.altKey) - item.pose[0],
          sz = snap(item.pose[2] + dz, e.altKey) - item.pose[2]
        point = [item.pose[0] + sx, item.pose[2] + sz]
        boxes = d.ids.map((id) => {
          const b = itemBounds(draft.world.items[id])
          return [b[0] + sx, b[1] + sz, b[2] + sx, b[3] + sz]
        })
        const moved = moveItems(draft, d.ids, dx, dz, e.altKey, { preview: true })
        point = [moved.world.items[d.ids[0]].pose[0], moved.world.items[d.ids[0]].pose[2]]
        boxes = Object.entries(moved.world.items)
          .filter(([id, i]) => d.ids.includes(id) || (i.gateFor && d.ids.includes(i.gateFor)))
          .map(([, i]) => itemBounds(i))
      } else {
        const item = catalog.get(type)
        if (!item) return
        boxes = [itemBounds({ ...item, pose: [point[0], item.pose[1], point[1], 0] })]
        const placed = placeItems(draft, item, ...p, e.altKey, { preview: true })
        const primary = placed.office.world.items[placed.ids[0]]
        point = [primary.pose[0], primary.pose[2]]
        boxes = Object.entries(placed.office.world.items)
          .filter(([id, i]) => id === placed.ids[0] || i.gateFor === placed.ids[0])
          .map(([, i]) => itemBounds(i))
      }
    } catch (e) {
      reason = e instanceof Error ? e.message : String(e)
    }
    hover = {
      point,
      boxes,
      client: [
        Math.max(4, Math.min(rect.width - 175, e.clientX - rect.left + 10)),
        Math.max(4, Math.min(rect.height - 52, e.clientY - rect.top + 12)),
      ],
      error: reason,
    }
  }
  function pointerMove(e: PointerEvent) {
    if (floorPick?.pointer === e.pointerId &&
      Math.hypot(e.clientX - floorPick.pixel[0], e.clientY - floorPick.pixel[1]) > 3) floorPick = undefined
    if (!drag && !armed) return
    if (drag && drag.id !== e.pointerId) return
    if (drag && Math.hypot(e.clientX - drag.pixel[0], e.clientY - drag.pixel[1]) > 3) drag.moving = true
    if (drag?.moving || armed) preview(e)
  }
  function pointerUp(e: PointerEvent) {
    if (floorPick?.pointer === e.pointerId) {
      selectRoom(floorPick.room)
      floorPick = undefined
      stage.focus({ preventScroll: true })
    }
    const d = drag,
      p = view?.ground(e.clientX, e.clientY)
    if (!d || e.pointerId !== d.id) return
    cancelDrag()
    if (!p) return
    if (d.moving && d.kind === 'room')
      change(() => moveRoom(draft, room, p[0] - d.start[0], p[1] - d.start[1]))
    if (d.moving && d.kind === 'window')
      change(() => moveWindow(draft, windowId, snap(p[0] - d.start[0], e.altKey), snap(p[1] - d.start[1], e.altKey)))
    if (d.kind === 'place') place(armed, p, e.altKey)
    if (d.moving && d.kind === 'move' && d.ids.length) {
      const move = (x: number, z: number) =>
        moveItems(draft, d.ids, p[0] - d.start[0] + x, p[1] - d.start[1] + z, e.altKey)
      change(() => move(0, 0))
      if (error && !d.ids.some((id) => draft.world.items[id].capabilities.includes('gown'))) {
        warning = {
          message: error,
          fixLabel: '가까운 빈 곳으로 이동',
          fix: () => change(() => nearbyPlacement(move)),
        }
        error = ''
      }
    }
    if (d.moving && d.kind === 'resize') resize(proposed(d, p, e.altKey))
    e.stopPropagation()
  }
  const mime = 'application/x-agent-office-item'
  function dragStart(e: DragEvent, i: Item) {
    if (!editEnabled || !e.dataTransfer) return
    armed = i.type
    mode = 'items'
    error = ''
    e.dataTransfer.setData(mime, i.type)
    e.dataTransfer.effectAllowed = 'copy'
  }
  function dragOver(e: DragEvent) {
    if (editEnabled && e.dataTransfer?.types.includes(mime)) {
      e.preventDefault()
      preview(e)
    }
  }
  function drop(e: DragEvent) {
    const type = e.dataTransfer?.getData(mime),
      p = view?.ground(e.clientX, e.clientY)
    if (!editEnabled || !type || !p) return
    e.preventDefault()
    hover = undefined
    place(type, p, e.altKey)
    stage.focus()
  }
  function target(id: string) {
    return draft.world.items[id] ?? draft.world.rooms[id] ?? draft.world.bays[id]
  }
  function rename(id: string) {
    if (!editEnabled || !target(id)) return
    renaming = id
    label = target(id).label
    requestAnimationFrame(() => {
      nameField?.focus()
      nameField?.select()
    })
  }
  function finishName(e: SubmitEvent) {
    e.preventDefault()
    const value = label.trim(),
      id = renaming
    if (!value) {
      error = '이름을 입력하세요.'
      return
    }
    change(() => renameSpace(draft, id, value))
    renaming = ''
  }
  function openName(e: MouseEvent) {
    if (mode === 'windows') return
    if ((e.target as HTMLElement).closest('button,input')) return
    const id = view?.pick(e.clientX, e.clientY)
    if (id) rename(id)
  }
  const edgeNames = [
    '서쪽 벽',
    '북쪽 벽',
    '동쪽 벽',
    '남쪽 벽',
    '북서 모서리',
    '북동 모서리',
    '남동 모서리',
    '남서 모서리',
  ]
  const edgeGroups = [[0], [1], [2], [3], [0, 1], [2, 1], [2, 3], [0, 3]]
  let handles = $derived.by(() => {
    void cameraVersion
    if (!view || !roomBounds || activeSpace?.kind === 'gowning' || activeSpace?.kind === 'fab-group' || mode !== 'walls') return []
    const [l, n, r, s] = roomBounds
    return [
      [l, (n + s) / 2],
      [(l + r) / 2, n],
      [r, (n + s) / 2],
      [(l + r) / 2, s],
      [l, n],
      [r, n],
      [r, s],
      [l, s],
    ].map(([x, z]) => view!.screen(x, z, 0.08))
  })
  let namePoint = $derived.by(() => {
    void cameraVersion
    if (!view) return
    if (mode === 'walls' && roomBounds && activeSpace?.kind !== 'fab-group')
      return view.screen((roomBounds[0] + roomBounds[2]) / 2, roomBounds[1], 0)
    if (mode === 'items' && selectedItem) return view.screen(selectedItem.pose[0], selectedItem.pose[2], 2)
  })
  let movePoint = $derived.by(() => {
    void cameraVersion
    if (!showMoveHandle || !roomBounds || !view) return
    const [l, n, r, s] = roomBounds
    return view.screen((l + r) / 2, n + Math.min(1.4, (s - n) / 2))
  })
  let windowMarkers = $derived.by(() => {
    void cameraVersion
    if (!view || mode !== 'windows') return []
    const camera = view
    return windowWalls.map(([id, wall]) => {
      const [dx, dz] = id === windowId ? windowShift : [0, 0]
      const project = ([x, z]: Point) => camera.screen(x + dx, z + dz, plan ? 0 : 2)
      const [x, y] = project(wall.from), [right, bottom] = project(wall.to)
      return { id, label: windowLabel(wall), x: (x + right) / 2, y: (y + bottom) / 2,
        width: Math.max(12, Math.hypot(right - x, bottom - y)), angle: Math.atan2(bottom - y, right - x) }
    })
  })
  function keyboardResize(e: KeyboardEvent, edges: number[]) {
    if (!editEnabled) return
    const dx = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
    const dz = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0
    if (!dx && !dz) return
    e.preventDefault()
    const b: Bounds = [...activeSpace!.bounds]
    for (const edge of edges) b[edge] = snap(b[edge] + (edge % 2 ? dz : dx) * (e.shiftKey ? 1 : 0.25), false)
    resize(b)
  }
  const metres = (n: number) => Number(n.toFixed(2)).toLocaleString('ko-KR')
</script>

<svelte:window onkeydown={keys} />
<header class="decor-heading">
  <h1>공간 꾸미기</h1>
  <div class="layout-actions">
    <button class="primary" disabled={!editEnabled} onclick={() => (layoutTool = 'wizard')}>레이아웃 만들기</button>
    <button disabled={!editEnabled} onclick={() => (layoutTool = 'preset')}>기본 배치 적용</button>
    <button disabled={!editEnabled} onclick={() => (layoutTool = 'oht')}>OHT 라인 최적화</button>
  </div>
</header>
{#if layoutTool === 'wizard'}
  <LayoutWizard office={draft} oncancel={()=>layoutTool=undefined} onapply={(next, teams)=>{
    change(()=>next, teams)
    room='office'
    mode='items'
    armed=''
    selected=[]
    layoutTool=undefined
    focus()
  }}/>
{:else if layoutTool}
  <BayLayoutPreview tool={layoutTool} office={draft} {templates} selectedSpace={room}
    oncancel={() => (layoutTool = undefined)}
    onapply={(next, bay) => {
      if (!editEnabled) return
      change(() => next)
      if (bay) room = bay
      selected = []
      armed = ''
      mode = 'items'
      layoutTool = undefined
      focus()
    }}
  />
{/if}
<section class="decor" aria-label="공간 배치 초안">
  <div class="bar">
    <label
      >편집 구역 <select
        value={room}
        onchange={(e) => {
          selectRoom(e.currentTarget.value)
          focus()
        }}
      >
        {#each spaces as s}
          <option value={s.id}>{s.label}{s.kind === 'cleanroom' ? ' · FAB' : s.kind === 'bay' ? ' · 라인' : ''}</option>
        {/each}
      </select></label
    >
    <div class="seg">
      <button class:current={mode === 'items'} onclick={() => (mode = 'items')}>가구·설비</button><button
        class:current={mode === 'walls'}
        onclick={() => {
          mode = 'walls'
          armed = ''
          focus()
        }}>벽·모서리</button
      >
      <button class:current={mode === 'windows'} onclick={editWindows}>창문</button>
    </div>
    <div class="seg">
      <button
        class:current={!plan}
        onclick={() => {
          setView(false)
        }}>입체</button
      ><button
        class:current={plan}
        onclick={() => {
          setView(true)
        }}>평면</button
      >
    </div>
  </div>
  <div class="editor-layout">
    <aside aria-label="배치 카탈로그">
      {#if mode === 'windows'}
      <h2>외벽 창문</h2>
      <label>창문 선택
        <select value={selectedWindow ? windowId : ''} onchange={(e) => {
          windowId = e.currentTarget.value
          if (draft.world.walls[windowId]) focus(draft.world.walls[windowId].room)
        }}>
          <option value="">창문 선택</option>
          {#each windowWalls as [id, wall]}<option value={id}>{windowLabel(wall)}</option>{/each}
        </select>
      </label>
      <button disabled={!editEnabled || !windowRepair || windowRepair.office === draft}
        onclick={() => change(() => repairOfficeWindows(draft).office)}>창문·유리 파티션 보정</button>
      {:else}
      <h2>카탈로그</h2>
      {#if motionCard && group === cardGroup}
        <p>{motionCard.label}에 필요한 장소 · {motionCard.place}</p>
        {#if motionCard.id === 'meeting'}<p>회의 테이블은 회의실 안에 배치하세요.</p>{/if}
      {/if}
      <div class="space-tools">
        <label
          ><span class="small">공간 종류</span><select aria-label="추가할 공간 종류" bind:value={kind}>
            {#each Object.entries(spaceKinds) as [value, name]}<option {value}>{name}</option>{/each}
          </select></label
        >
        {#if kind === 'work'}<label class="team-option">
          <input type="checkbox" bind:checked={createTeam} disabled={!editEnabled} />기본 팀 구성 (5명)
        </label>{/if}
        <button disabled={!editEnabled} onclick={() => createSpace()}>{kind === 'work' ? '새 파트 추가' : '공간 추가'}</button>
      </div>
      <label
        ><span class="small">분류</span><select
          aria-label="카탈로그 분류"
          value={group}
          onchange={(e) => setGroup(e.currentTarget.value)}
        >
          {#if motionCard && motionCard.id !== 'query'}<option value={cardGroup}>{cardGroup}</option>{/if}
          {#each groups as g}<option value={g}>{g === 'HBM' ? 'S.PKG (HBM)' : g}</option>{/each}
        </select></label
      >
      <input placeholder="이름으로 찾기" aria-label="설비 찾기" bind:value={query} />
      {#if selectedItem && seasonalEntry(selectedItem)}
        <label>표시 시기
          <select disabled={!editEnabled} value={selectedItem.seasonVisibility ?? (seasonalEntry(selectedItem)?.season === 'default' ? 'always' : 'season')}
            onchange={(e) => {
              const id = selected[0], seasonVisibility = e.currentTarget.value as 'always' | 'season'
              change(() => ({ ...draft, world: { ...draft.world, items: {
                ...draft.world.items, [id]: { ...draft.world.items[id], seasonVisibility },
              } } }))
            }}>
            <option value="season">해당 계절 테마일 때만</option><option value="always">항상</option>
          </select>
        </label>
        <label>크기 배율<input type="number" min="0.1" step="0.1" disabled={!editEnabled}
          value={selectedItem.scale?.[0] ?? 1}
          onchange={(e) => { const value = e.currentTarget.valueAsNumber; change(() => scaleSeasonalItem(draft, selected[0], value)) }} /></label>
      {/if}
      <div class="tiles">
        {#each visible as i (i.type)}
          {@const thumbnail = seasonalEntry(i) ? '/assets/seasons/' + i.type + '.webp' : thumbnails[i.type]}
          <button
            class:seasonal={group === '시즌 장식'}
            class:active={armed === i.type}
            disabled={!editEnabled}
            draggable={editEnabled}
            data-type={i.type}
            ondragstart={(e) => dragStart(e, i)}
            ondragend={() => {
              hover = undefined
              armed = ''
            }}
            onclick={() => {
              armed = armed === i.type ? '' : i.type
              mode = 'items'
              error = ''
            }}
            title={i.label + ' · 끌어서 배치'}
            >{#if thumbnail}<img src={thumbnail} alt="" draggable="false" />{/if}
            <span>{i.label}</span>
          </button>
        {:else}<p>검색 결과가 없습니다.</p>{/each}
      </div>
      {/if}
    </aside>
    <div class="mapcol">
      <!-- svelte-ignore a11y_no_noninteractive_tabindex a11y_no_static_element_interactions -->
      <div
        class="stage"
        bind:this={stage}
        role="group"
        aria-label="배치 지도"
        tabindex="0"
        onpointerdowncapture={pointerDown}
        onpointermove={pointerMove}
        onpointerup={pointerUp}
        onpointercancel={cancelDrag}
        onlostpointercapture={(e) => {
          if (e.target === stage && drag?.id === e.pointerId) cancelDrag()
        }}
        ondragover={dragOver}
        ondrop={drop}
        ondblclick={openName}
        onpointerleave={() => {
          if (!drag) hover = undefined
        }}
      >
        <div class="surface" bind:this={siteHost}></div>
        {#each windowMarkers as marker (marker.id)}
          <button class="window-marker" data-window={marker.id}
            aria-label={'창문 선택 · ' + marker.label} aria-pressed={windowId === marker.id}
            style:left={marker.x + 'px'} style:top={marker.y + 'px'} style:width={marker.width + 'px'}
            style:transform={'translate(-50%, -50%) rotate(' + marker.angle + 'rad)'}
            onclick={() => (windowId = marker.id)}></button>
        {/each}
        {#if failed}<p class="loaderror">
            3D 보기를 열 수 없습니다. 브라우저의 WebGL 설정을 확인하세요.
          </p>{/if}
        {#if mode === 'walls' && handles.length}
          <svg aria-hidden="true" class="guides">
            <polygon
              points={handles
                .slice(4)
                .map((p) => p.join(','))
                .join(' ')}
            />
            {#each [[7, 4], [4, 5], [5, 6], [6, 7]] as [a, b], edge}
              <line
                data-edges={edge}
                x1={handles[a][0]}
                y1={handles[a][1]}
                x2={handles[b][0]}
                y2={handles[b][1]}
              />
            {/each}
          </svg>
          {#each handles as p, i}<button
              aria-label={activeSpace?.label + ' ' + edgeNames[i]}
              title={edgeNames[i] + ' 드래그'}
              class="handle"
              class:corner={i >= 4}
              data-edges={edgeGroups[i].join(',')}
              disabled={!editEnabled}
              style:left={p[0] + 'px'}
              style:top={p[1] + 'px'}
              onkeydown={(e) => keyboardResize(e, edgeGroups[i])}
            ></button>{/each}
        {/if}
        {#if movePoint}
          <button class="move-room" data-move-room
            style:left={movePoint[0] + 'px'} style:top={movePoint[1] + 'px'}
            title="드래그 또는 방향키 · Shift+방향키로 1m 이동">영역 이동</button>
        {/if}
        {#if namePoint && !renaming}
          <button
            class="nametag"
            style:left={namePoint[0] + 'px'}
            style:top={namePoint[1] + 'px'}
            title="두 번 눌러 이름 변경"
            ondblclick={() => rename(mode === 'walls' ? room : selected[0])}
          >
            {mode === 'walls' ? activeSpace?.label : selectedItem && selectedItem.label}
          </button>
        {/if}
        {#if renaming}<form class="rename" onsubmit={finishName}>
            <input
              bind:this={nameField}
              bind:value={label}
              aria-label="지도 이름"
              required
              maxlength="120"
              onkeydown={(e) => {
                if (e.key === 'Escape') renaming = ''
              }}
            />
            <button class="primary" disabled={!editEnabled}>적용</button><button
              type="button"
              onclick={() => (renaming = '')}>취소</button
            >
          </form>{/if}
        {#if hover}<div
            class="cursor"
            class:invalid={!!hover.error}
            style:left={hover.client[0] + 'px'}
            style:top={hover.client[1] + 'px'}
          >
            {#if mode === 'walls' && roomBounds}{metres(roomBounds[2] - roomBounds[0])} × {metres(
                roomBounds[3] - roomBounds[1],
              )} m
            {:else}X {metres(hover.point[0])} · Z {metres(hover.point[1])} m{/if}
            {#if hover.error}<small>{hover.error}</small>{/if}
          </div>{/if}
        <div class="zoom">
          <button aria-label="지도 확대" onclick={() => view?.zoom(1.3)}>+</button><button
            aria-label="지도 축소"
            onclick={() => view?.zoom(1 / 1.3)}>−</button
          >
        </div>
      </div>
      <div class="inspector">
        {#if mode === 'windows'}
          {#if selectedWindow}
            <strong>{selectedWindow.auto ? '자동 창문' : '사용자 창문'}</strong>
            <span>{windowLabel(selectedWindow)}</span>
          {:else}<span>외벽 창문 {windowWalls.length}개</span>{/if}
          <button disabled={!editEnabled || !selectedWindow} onclick={deleteWindow}>창문 삭제</button>
        {:else if mode === 'walls' && roomBounds}
          <strong>{activeSpace?.label}</strong><span
            >{metres(roomBounds[2] - roomBounds[0])} × {metres(roomBounds[3] - roomBounds[1])} m</span
          >
          {#if activeSpace?.kind === 'work'}
            <output aria-label="파트 좌석 배치">{typeof draft.world.rooms[room].podSeats === 'number' ? '자동 배치' : '수동 배치'}</output>
            {#if draft.world.rooms[room].podSeats === 'custom' && draft.parts.some(part => part.areaId === room)}
              <button disabled={!editEnabled} onclick={() => change(() => restoreAutomaticPod(draft, room))}>자동 배치로 되돌리기</button>
            {/if}
          {/if}
          {#if activeSpace?.kind === 'meeting'}<label
              ><input
                type="checkbox"
                disabled={!editEnabled}
                checked={draft.world.rooms[room].scaleTable ?? false}
                onchange={(e) =>
                  change(() => ({
                    ...draft,
                    world: {
                      ...draft.world,
                      rooms: {
                        ...draft.world.rooms,
                        [room]: { ...draft.world.rooms[room], scaleTable: e.currentTarget.checked },
                      },
                    },
                  }))}
              />테이블 함께 조절</label
            >{/if}
          {#if activeSpace?.kind !== 'fab-group'}
            <button disabled={!editEnabled} onclick={() => rename(room)}>이름 변경</button>
            <button disabled={!editEnabled} onclick={() => createSpace(true)}>공간 복제</button>
            <button disabled={!editEnabled} onclick={deleteSpace}>공간 삭제</button>
          {/if}
        {:else}
          <select
            aria-label="배치 항목 선택"
            value={selected.length === 1 ? selected[0] : ''}
            onchange={(e) => {
              choose(e.currentTarget.value, false)
              armed = ''
            }}
          >
            <option value="">{selected.length ? selected.length + '개 선택' : '배치 항목 선택'}</option>
            {#each Object.entries(draft.world.items) as [id, i]}<option value={id}>{i.label}</option>{/each}
          </select>
          {#if selectedItem}<span class="meters"
              >X {metres(selectedItem.pose[0])} · Z {metres(selectedItem.pose[2])} m · {metres(
                selectedItem.pose[3],
              )}°</span
            >{/if}
          <button title="R / Shift+R" disabled={!editEnabled || !selected.length} onclick={() => rotate(1)}
            >회전</button
          >
          <button disabled={!editEnabled || !selected.length} onclick={copy}>복제</button>
          <button disabled={!editEnabled || !selected.length} onclick={remove}>삭제</button>
        {/if}
      </div>
      <p class="hint">
        {mode === 'windows'
          ? '창문을 끌거나 선택 후 방향키로 옮기세요. 옮기거나 삭제한 창문은 자동 배치에서 제외됩니다.'
          : mode === 'walls'
          ? activeSpace?.kind === 'fab-group'
            ? '영역 이동을 끌거나 방향키로 연결된 FAB를 함께 옮기세요.'
            : '벽 중앙이나 모서리를 끌어 방 크기를 바꾸세요.'
          : '카탈로그에서 끌어 놓으세요. Shift로 다중 선택, Alt로 자유 배치합니다.'}
      </p>
    </div>
  </div>
  {#if warning}<div class="warning" role="status">
      <span>{warning.message}</span>
      {#if warning.fix}<button disabled={!editEnabled} onclick={warning.fix}>{warning.fixLabel}</button>{/if}
    </div>{:else if missingPassage}
    <div class="warning" role="status">
      <span>사무실과 팹 사이에 환복 통로가 없습니다.</span>
      <button
        disabled={!editEnabled}
        onclick={() => {
          kind = 'gowning'
          createSpace()
        }}>에어샤워 연결</button
      >
    </div>
  {/if}
  {#if gateRepair.warnings.length || gateRepair.added.length}
    <div class="warning" role="status">
      <span>{gateRepair.warnings.join(' ') || '에어샤워에 연결할 수 있는 스피드게이트가 있습니다.'}</span>
      <button disabled={!editEnabled || !gateRepair.added.length} onclick={repairGates}>스피드게이트 보정</button>
    </div>
  {/if}
  <footer>
    <span role="status" class:bad={!!error}
      >{error || (dirty ? '저장하지 않은 배치' : saved ? '배치를 저장했습니다.' : '0.25 m 격자')}</span
    >
    {#if dirty && office !== base}<button
        onclick={() => {
          reset(office)
          error = ''
        }}>최신 배치 열기</button
      >{/if}
    <button disabled={!editEnabled || !canUndo} onclick={undo}>실행 취소</button><button
      disabled={!editEnabled || !canRedo}
      onclick={redo}>다시 실행</button
    >
    <button class="primary" disabled={!editEnabled || !dirty} onclick={save}
      >{saving ? '저장 중…' : '배치 저장'}</button
    >
  </footer>
</section>

<style>
  .team-option { display: flex; align-items: center; gap: .35rem; font-size: .85rem; }
  .team-option input { width: auto; }
  .space-tools {
    display: grid;
    gap: 5px;
    border-bottom: 1px solid var(--line);
    padding-bottom: 10px;
  }
  .warning {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 14px;
    color: var(--ink);
    border-top: 1px solid var(--line);
  }
  .decor-heading, .layout-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .decor-heading {
    justify-content: space-between;
    padding: 22px 24px 14px;
  }
  .decor {
    margin: 0 24px 24px;
  }
  @media (max-width: 750px) {
    .decor {
      margin: 0 8px 10px;
    }
    .decor-heading {
      padding: 12px;
    }
  }
  .decor {
    border: 1px solid var(--line);
    border-radius: 9px;
    overflow: hidden;
    background: var(--paper);
    max-width: 100%;
    color: var(--ink);
  }
  .bar,
  .inspector,
  footer {
    display: flex;
    align-items: center;
    gap: 9px;
    flex-wrap: wrap;
    padding: 12px 15px;
  }
  .bar {
    border-bottom: 1px solid var(--line);
    justify-content: space-between;
  }
  .bar label,
  .inspector label {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  select,
  input {
    background: var(--paper);
    border: 1px solid var(--line);
    border-radius: 5px;
    min-height: 34px;
    padding: 5px 8px;
    min-width: 0;
  }
  .seg {
    display: flex;
  }
  .seg button {
    border-radius: 0;
  }
  .seg button:first-child {
    border-radius: 5px 0 0 5px;
  }
  .seg button:last-child {
    border-radius: 0 5px 5px 0;
    border-left: 0;
  }
  .current,
  .active {
    background: var(--sel);
    color: var(--ink);
    font-weight: 600;
    box-shadow: inset 0 -2px #b46640;
  }
  .editor-layout {
    display: grid;
    grid-template-columns: minmax(140px, 184px) minmax(0, 1fr);
  }
  aside {
    padding: 14px 12px;
    border-right: 1px solid var(--line);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  aside h2 {
    font-size: 15px;
  }
  aside label {
    display: grid;
    gap: 4px;
  }
  .small,
  .hint,
  .meters {
    font-size: 12px;
    color: var(--soft);
  }
  .tiles {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 5px;
    align-content: start;
    overflow: auto;
    max-height: clamp(260px, 46vh, 520px);
  }
  .tiles button {
    padding: 3px;
    min-height: 64px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 1px;
    font-size: 12px;
    line-height: 1.3;
    word-break: keep-all;
  }
  .tiles button.seasonal {
    min-height: 88px;
    overflow-wrap: anywhere;
  }
  .tiles button:disabled {
    opacity: 0.85;
  }
  .tiles img {
    width: 100%;
    height: 40px;
    object-fit: contain;
  }
  .mapcol {
    min-width: 0;
    background: var(--ground);
  }
  .stage {
    height: clamp(300px, 54vh, 600px);
    position: relative;
    overflow: hidden;
    touch-action: none;
    background: var(--scene);
  }
  .surface,
  .guides {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }
  .surface :global(canvas) {
    display: block;
    width: 100%;
    height: 100%;
  }
  .guides {
    pointer-events: none;
  }
  .guides line {
    pointer-events: stroke;
    stroke: transparent;
    stroke-width: 10px;
    cursor: grab;
  }
  .guides polygon {
    fill: #b07b4520;
    stroke: #a66034;
    stroke-width: 2;
  }
  .handle,
  .window-marker,
  .move-room,
  .nametag {
    position: absolute;
    transform: translate(-50%, -50%);
    z-index: 1;
  }
  .window-marker {
    height: 16px;
    min-height: 0;
    padding: 0;
    border: 0;
    border-radius: 0;
    background: linear-gradient(transparent 29%, #267384 30% 70%, transparent 71%);
    cursor: grab;
    touch-action: none;
  }
  .window-marker[aria-pressed='true'] {
    background: linear-gradient(transparent 17%, #c56127 18% 82%, transparent 83%);
  }
  .handle {
    border-radius: 50%;
    min-height: 0;
    width: 15px;
    height: 15px;
    padding: 0;
    background: #fff;
    border: 2px solid #a66034;
    touch-action: none;
    cursor: grab;
  }
  .handle.corner {
    width: 17px;
    height: 17px;
    border-radius: 4px;
  }
  .handle:active {
    cursor: grabbing;
  }
  .move-room {
    min-height: 36px;
    padding: 2px 10px;
    white-space: nowrap;
    touch-action: none;
    cursor: grab;
  }
  .move-room:active {
    cursor: grabbing;
  }
  .nametag {
    min-height: 24px;
    font-size: 12px;
    white-space: nowrap;
    transform: translate(-50%, -115%);
    padding: 2px 6px;
    max-width: 160px;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .rename {
    position: absolute;
    top: 8px;
    left: 8px;
    right: 8px;
    display: flex;
    justify-content: center;
    gap: 4px;
    z-index: 2;
  }
  .cursor,
  .loaderror {
    position: absolute;
    background: var(--paper);
    color: var(--ink);
    border: 1px solid var(--line);
    border-radius: 5px;
    padding: 4px 8px;
    pointer-events: none;
  }
  .cursor {
    font-size: 12px;
    z-index: 3;
  }
  .cursor small {
    display: block;
  }
  .invalid,
  .bad {
    color: #a64131;
  }
  .cursor.invalid {
    border-color: #ad4935;
  }
  :global(:root[data-theme='dark']) .bad,
  :global(:root[data-theme='dark']) .invalid {
    color: #ffb7a1;
  }
  .zoom {
    position: absolute;
    bottom: 10px;
    right: 10px;
    display: flex;
    gap: 4px;
  }
  .zoom button {
    font-size: 18px;
    width: 34px;
    padding: 2px;
  }
  .inspector {
    background: var(--paper);
    border-top: 1px solid var(--line);
    padding: 8px;
    gap: 6px;
  }
  .inspector select {
    max-width: 170px;
  }
  .hint {
    padding: 5px 10px 8px;
    background: var(--paper);
  }
  footer {
    border-top: 1px solid var(--line);
  }
  footer span {
    margin-right: auto;
  }
  @media (max-width: 750px) {
    .editor-layout {
      grid-template-columns: 1fr;
    }
    aside {
      border: 0;
      border-bottom: 1px solid var(--line);
      display: grid;
      grid-template-columns: auto 1fr;
    }
    aside h2,
    .small {
      display: none;
    }
    .tiles {
      grid-column: 1/-1;
      grid-auto-flow: column;
      grid-auto-columns: 72px;
      grid-template-columns: none;
      max-height: 85px;
    }
    .bar {
      padding: 8px;
    }
    .stage {
      height: 360px;
    }
  }
</style>
