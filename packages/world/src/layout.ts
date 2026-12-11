import { repairOfficeWindows } from './office-windows.js'
import authored from '../data/office.json' with { type: 'json' }
import catalogFloor from '../data/catalog-office.json' with { type: 'json' }
import templates from './layout-templates.json' with { type: 'json' }
import { placeItems, resizeRoom, resizeConflict } from './decor.js'
import { customSeatPoses, furnishPod, isAgentDesk, isPodPartition, podDepth, podHead, podWidth, podRowBounds, sameFurniture, unchangedPod } from './part-pods.js'
import { optionalEquipmentTemplates } from './equipment.js'
import { contains, itemBounds, transform } from './geometry.js'
import { previewOhtOptimization } from './oht.js'
import { bayPresets, measureGrid } from './presets/index.js'
import type { Bounds, Item, Office, OfficePart } from './types.js'
import { assertOffice } from './validate.js'
import { repairFabAccess } from './shower-gates.js'
import { isTeamLeaderDesk } from './routing.js'

// Catalog fixtures retain the authored furniture and instrument geometry independently of installed layouts.
export const catalogOffice = catalogFloor as unknown as Office
const catalog = catalogOffice.world.items
const officeTemplate = templates.office
export type LineTemplateId = keyof typeof templates.lines
export const lineTemplateNames = Object.fromEntries(
  Object.entries(templates.lines).map(([id, t]) => [id, t.name]),
) as Record<LineTemplateId, string>
export interface LayoutRecipe {
  parts: OfficePart[]
  meetingRooms: number
  lounges: number
  analysis: boolean
  lines: { id: string; name: string; template: LineTemplateId; metrology: boolean }[]
}

export function defaultLayoutRecipe(memberIds: string[] = []): LayoutRecipe {
  const parts: OfficePart[] = structuredClone(authored.parts)
  Array.from(new Set(memberIds)).forEach((id, index) => {
    const part = parts[index % parts.length]
    part.memberIds.push(id)
    part.leadAgent ??= id
  })
  return {
    parts,
    meetingRooms: 2,
    lounges: 1,
    analysis: true,
    lines: [
      { id: 'cpkg', name: lineTemplateNames.pkg, template: 'pkg', metrology: false },
      { id: 'spkg', name: lineTemplateNames.hbm, template: 'hbm', metrology: false },
    ],
  }
}

export class DeskCapacityError extends Error {}

function placePartDesk(office: Office, room: string) {
  const [l, n, r, s] = office.world.rooms[room].bounds
  const template = { ...catalog[officeTemplate.desk], room }
  for (let z = n + 1.5; z <= s - 1.5; z += 2.5)
    for (let x = l + 2; x <= r - 2; x += 3.5) {
      try {
        const next = placeItems(office, template, x, z, true)
        const candidate = next.office.world.items[next.ids[0]]
        if (candidate.room !== room) continue
        const spot = transform(candidate.workSpots[0].offset, candidate.pose)
        if (!Object.values(office.world.items).some(i => contains(itemBounds(i), spot[0], spot[2]))) return next
      } catch {
        // The candidate intersects furniture, an opening or another work spot.
      }
    }
}

function placeTeamLeaderDesk(office: Office, leader: string): Office {
  const label = (office.avatars[leader]?.displayName ?? '팀 리더') + ' 책상'
  const lobby = office.world.rooms.office
  if (lobby?.kind === 'office') {
    const [, , right, south] = lobby.bounds
    try {
      const next = placeItems(office, { ...catalog[officeTemplate.desk], room: 'office' }, right - 8, south - 2.3, true)
      const desk = next.office.world.items[next.ids[0]]
      if (isTeamLeaderDesk(next.office, desk)) {
        desk.label = label
        desk.deskOwner = leader
        return next.office
      }
    } catch {
      // Customized lobbies can already have furniture in the entrance spot.
    }
  }
  const spare = Object.values(office.world.items).find(item => !item.deskOwner && isTeamLeaderDesk(office, item))
  if (spare) {
    spare.deskOwner = leader
    return office
  }
  for (const room of Object.keys(office.world.rooms)) {
    if (!isTeamLeaderDesk(office, { ...catalog[officeTemplate.desk], room })) continue
    const next = placePartDesk(office, room)
    if (next) {
      const desk = next.office.world.items[next.ids[0]]
      desk.label = label
      desk.deskOwner = leader
      return next.office
    }
  }
  throw new DeskCapacityError('팀 리더의 책상을 놓을 사무 공간이 부족합니다.')
}

function appendCustomDesk(office: Office, room: string) {
  const count = Object.values(office.world.items).filter(i => i.room === room && isAgentDesk(i)).length
  for (const [x, , z, yaw] of customSeatPoses(office.world.rooms[room], count)) {
    try {
      const template = { ...catalog[officeTemplate.desk], room }
      const next = placeItems(office, template, x, z, true, { yaw })
      const desk = next.office.world.items[next.ids[0]]
      const [sx, , sz] = transform(desk.workSpots[0].offset, desk.pose)
      if (desk.room === room && !Object.values(office.world.items).some(i => contains(itemBounds(i), sx, sz))) return next
    } catch {
      // This slot is occupied by a manually arranged desk, partition or opening.
    }
  }
}

// Former wizards emitted a three-column grid, and roster reconciliation filled its
// remaining space by deterministic first-fit. Replay those placements before adopting
// an unmarked room. A moved desk, extra prop or hand-authored wall preserves the layout.
function legacyPod(office: Office, part: OfficePart, entries: [string, Item][]) {
  const room = office.world.rooms[part.areaId]
  if (room.podSeats !== undefined || room.kind !== 'work' || room.parent !== 'office') return false
  const [l, n, r, s] = room.bounds
  const index = office.parts.indexOf(part)
  const { deskColumns, deskPitch, partWidth, roomDepth } = officeTemplate
  if (r - l !== partWidth) return false
  if (!entries.length) {
    const original = authored.parts.find(p => p.areaId === part.areaId)
    if (!original || n !== -3 - roomDepth || s !== -3) return false
    const stock = authored.world.rooms[original.areaId as keyof typeof authored.world.rooms].bounds
    if (l !== stock[0] && r !== stock[2]) return false
  }
  function generatedLabel(item: Item) {
    if (item.label === catalog[officeTemplate.desk].label) return true
    const owner = item.deskOwner
    return !!owner && [office.avatars[owner]?.displayName, owner.slice('agent/'.length)]
      .some(name => name && item.label === name + ' 책상')
  }
  const extra: [string, Item][] = []
  let grid = 0
  for (const [key, item] of entries) {
    const gridSlot = key.match(/^part-desk-(\d+)-(\d+)$/)
    let template: Item, pose: Item['pose']
    if (gridSlot && Number(gridSlot[1]) === index && Number(gridSlot[2]) === grid) {
      if (!generatedLabel(item)) return false
      template = catalog[officeTemplate.desk]
      pose = [l + 3 + grid % deskColumns * deskPitch[0], 0, n + 3 + Math.floor(grid / deskColumns) * deskPitch[1], 0]
      grid++
    } else if (key === 'part-partition-' + index) {
      template = catalog['work-glazed-screen']
      if (item.label !== template.label) return false
      pose = [(l + r) / 2, 0, s - 0.35, 0]
    } else if (/^workstation-\d+$/.test(key)) {
      if (!generatedLabel(item)) return false
      extra.push([key, item])
      continue
    } else return false
    if (!sameFurniture(item, { ...template, room: part.areaId, pose })) return false
  }
  if (s - n !== Math.max(roomDepth, Math.max(1, Math.ceil(grid / deskColumns)) * deskPitch[1] + 3)) return false
  if (extra.length) {
    let replay = { ...office, world: { ...office.world, items: { ...office.world.items } } }
    for (const [key] of extra) delete replay.world.items[key]
    for (const [, item] of extra) {
      const next = placePartDesk(replay, part.areaId)
      if (!next || !sameFurniture(item, next.office.world.items[next.ids[0]])) return false
      replay = next.office
    }
  }
  return true
}

export function assignPartDesks(source: Office, mode: 'edit' | 'reconcile' = 'edit'): Office {
  let office = structuredClone(source)
  let geometryChanged = false
  const needed = new Map(office.parts.flatMap((p) => p.memberIds.map((id) => [id, p.areaId] as const)))
  const leader = office.routing.leaderAgent
  for (const item of Object.values(office.world.items)) {
    if (item.deskOwner && (item.deskOwner === leader
      ? !isTeamLeaderDesk(office, item)
      : needed.get(item.deskOwner) !== item.room || !isAgentDesk(item)))
      delete item.deskOwner
  }
  const fixedPlaces = new Set(Object.values(office.activities).flatMap(a => [
    a.main, ...a.places, ...(a.indicators ?? []).flatMap(i => [i.at, ...i.targets]),
  ]))
  const rows = new Map<string, OfficePart[]>()
  const managed = new Set<string>()
  for (const p of office.parts) {
    const room = office.world.rooms[p.areaId]
    if (!room) throw Error(p.name + '의 사무 공간을 선택하세요.')
    if (mode === 'edit') room.label = p.name
    const items = Object.entries(office.world.items).filter(([, item]) => item.room === p.areaId)
    const fixed = items.some(([id, item]) => fixedPlaces.has(id) &&
      (room.podSeats === undefined || isAgentDesk(item) || isPodPartition(id, item))) ||
      Object.values(office.world.walls).some(w => w.room === p.areaId && !w.auto && !w.generatedEnclosure)
    const automatic = unchangedPod(office, p.areaId, items)
    if ((automatic && (!fixed || room.podSeats === p.memberIds.length)) || (!fixed && legacyPod(office, p, items))) {
      const key = JSON.stringify([room.parent, room.bounds[3]])
      const row = rows.get(key) ?? []
      row.push(p)
      rows.set(key, row)
      managed.add(p.areaId)
    } else if (typeof room.podSeats === 'number' || items.some(([id]) => /^part-desk-\d+-\d+$/.test(id))) {
      room.podSeats = 'custom'
    }
  }
  for (const row of rows.values()) {
    // Pods can share an edge after a room move while keeping different depths.
    // Refit the row when there is a legacy pod or the number of seats changes.
    const needsRefit = row.some(part => office.world.rooms[part.areaId].podSeats !== part.memberIds.length)
    const bounds = needsRefit ? podRowBounds(office, row) : row.map(part => office.world.rooms[part.areaId].bounds)
    if (!bounds) throw new DeskCapacityError(row[0].name + '의 좌석을 놓을 공간이 부족합니다.')
    for (const [index, part] of row.entries()) {
      const room = office.world.rooms[part.areaId]
      const priorHead = podHead(office, part.areaId)
      const resized = bounds[index].some((value, axis) => Math.abs(value - room.bounds[axis]) > 1e-6)
      if (room.podSeats !== part.memberIds.length || resized) {
        for (const [id, item] of Object.entries(office.world.items))
          if (item.room === part.areaId && (room.podSeats === undefined || isAgentDesk(item) || isPodPartition(id, item)))
            delete office.world.items[id]
        if (resized) office = resizeRoom(office, part.areaId, bounds[index])
        geometryChanged = true
      }
      furnishPod(office, part, priorHead)
    }
  }
  for (const p of office.parts) {
    if (managed.has(p.areaId)) continue
    const custom = office.world.rooms[p.areaId].podSeats === 'custom'
    const place = custom ? appendCustomDesk : placePartDesk
    const assigned = new Set(Object.values(office.world.items).filter(i => i.room === p.areaId).map(i => i.deskOwner))
    const pending = p.memberIds.filter(id => !assigned.has(id))
    for (const [index, id] of pending.entries()) {
      let seat = Object.values(office.world.items).find(
        i => i.room === p.areaId && !i.deskOwner && isAgentDesk(i),
      )
      if (!seat) {
        let next = place(office, p.areaId)
        if (!next && (custom || mode === 'reconcile')) {
          const [l, n, r, s] = office.world.rooms[p.areaId].bounds
          const count = pending.length - index
          const depth = 4 + Math.ceil(count / Math.max(1, Math.floor((r - l - 1) / 3.5))) * 3.5
          const width = 4 + Math.ceil(count / Math.max(1, Math.floor((s - n - 1) / 2.5))) * 3.5
          const bounds: Bounds[] = [
            [l, n, r, s + depth], [l, n - depth, r, s],
            [l - width, n, r, s], [l, n, r + width, s],
          ]
          for (const candidate of bounds) {
            const expanded = resizeRoom(office, p.areaId, candidate)
            if (resizeConflict(office, expanded, p.areaId)) continue
            next = place(expanded, p.areaId)
            if (next) break
          }
        }
        if (!next)
          throw new DeskCapacityError(p.name + '에 책상 공간이 부족합니다. 사무 공간을 확장하거나 레이아웃을 생성하세요.')
        office = next.office
        seat = office.world.items[next.ids[0]]
      }
      seat.deskOwner = id
    }
  }
  if (leader && !Object.values(office.world.items).some(item => item.deskOwner === leader))
    office = placeTeamLeaderDesk(office, leader)
  if (geometryChanged) office = repairOfficeWindows(office).office
  assertOffice(office)
  return office
}

function buildOfficeRooms(office: Office, recipe: LayoutRecipe) {
  const { rooms, items, walls } = office.world
  const { partWidth: width, aisle, roomDepth } = officeTemplate
  const right = -1,
    left = right - 2 * width - aisle
  rooms.office = {
    label: '사무실',
    kind: 'office',
    bounds: [left - 1, -4, 0, 3],
    finish: 'tile',
    tags: ['office'],
  }
  const ends = [-3, -3]
  const addRoom = (id: string, label: string, kind: string, depth: number) => {
    if (
      !id ||
      ['__proto__', 'prototype', 'constructor', 'cleanroom', 'analysis'].includes(id) ||
      Object.hasOwn(rooms, id)
    )
      throw Error('중복되거나 사용할 수 없는 공간 ID입니다.')
    const side = ends[0] >= ends[1] ? 0 : 1
    const roomWidth = kind === 'work' ? podWidth : width
    const x = left + side * (width + aisle) + (side === 0 ? width - roomWidth : 0)
    const z = ends[side] - depth
    ends[side] = z - 1
    rooms[id] = {
      label,
      kind,
      bounds: [x, z, x + roomWidth, z + depth],
      parent: 'office',
      finish: kind === 'lounge' ? 'wood' : 'carpet',
      tags: [kind],
    }
    rooms.office.bounds[1] = Math.min(...ends)
    return { x, z, side }
  }
  const place = (template: string, key: string, room: string, x: number, z: number, yaw = 0) => {
    const item = structuredClone(catalog[template])
    item.room = room
    item.pose = [x, 0, z, yaw]
    delete item.deskOwner
    items[key] = item
    return item
  }
  for (let i = 0; i < office.parts.length; i += 2) {
    const pair = office.parts.slice(i, i + 2)
    const depth = Math.max(...pair.map(p => podDepth(p.memberIds.length)))
    for (const part of pair) {
      addRoom(part.areaId, part.name, 'work', depth)
      furnishPod(office, part)
    }
  }
  if (recipe.analysis) {
    const id = 'office-analysis'
    const { x, z } = addRoom(id, '분석 구역', 'analysis', officeTemplate.analysis.depth)
    for (const fixture of officeTemplate.analysis.fixtures) {
      const isDesk = fixture.item === officeTemplate.desk
      const item = place(
        fixture.item,
        isDesk ? 'analysis-desk' : fixture.item,
        id,
        x + fixture.x,
        z + fixture.z,
      )
      if (isDesk) item.label = '공용 분석 책상'
    }
  }
  for (const [kind, count] of [
    ['meeting', recipe.meetingRooms],
    ['lounge', recipe.lounges],
  ] as const) {
    for (let j = 0; j < count; j++) {
      const id = j ? kind + '-' + (j + 1) : kind
      const label = (kind === 'meeting' ? '회의실' : '라운지') + ' ' + (j + 1)
      const { x, z, side } = addRoom(id, label, kind, roomDepth)
      for (const spec of officeTemplate[kind])
        place(spec.item, j ? spec.item + '-' + (j + 1) : spec.item, id, x + spec.x, z + spec.z)
      if (kind === 'meeting') {
        const edge = side === 0 ? x + width : x
        walls[id + '-entry'] = {
          room: id,
          kind: 'glass',
          from: [edge, z],
          to: [edge, z + roomDepth],
          openings: [{ at: roomDepth / 2, width: 2.5, toRoom: 'office' }],
        }
      }
    }
  }
}

function buildFab(office: Office, recipe: LayoutRecipe) {
  const { rooms, items, bays } = office.world
  if (!recipe.lines.length) return
  let floorId = 'cleanroom',
    left = 0
  let fab = (rooms[floorId] = {
    kind: 'cleanroom',
    label: '팹',
    finish: 'tile',
    bounds: [0, -5, 12, 5] as Bounds,
  })
  items.airlock = { ...structuredClone(catalog.airlock), room: 'office', pose: [0, 0, 0, 0] }
  let north = 5
  const equipment = new Map(
    [...Object.values(catalog), ...optionalEquipmentTemplates('cleanroom')].map((i) => [i.type, i]),
  )
  function addBay(key: string, label: string, presetId: string, groupIndexes: number[], tag: string) {
    const preset = bayPresets.find((p) => p.id === presetId)!
    const types = groupIndexes.flatMap((g) => preset.groups[g].types)
    const machines = types.map((type) => {
      const item = structuredClone(equipment.get(type)!)
      item.room = floorId
      item.pose = [0, 0, 0, 0]
      item.bay = key
      delete item.processFrom
      return item
    })
    const { cells, margin, columnPitch, rowPitch } = measureGrid(machines, preset.columns)
    const bounds: Bounds = [
      left + 3,
      north,
      left + 3 + margin * 2 + (preset.columns - 1) * columnPitch,
      north + margin * 2 + (Math.ceil(types.length / preset.columns) - 1) * rowPitch,
    ]
    bays[key] = { label, room: floorId, bounds, tags: [tag] }
    const ids = new Map<string, string>()
    for (const [i, item] of machines.entries()) {
      const id = key + '-' + item.type
      const { row, column } = cells[i]
      item.pose = [bounds[0] + margin + column * columnPitch, 0, north + margin + row * rowPitch, 0]
      if (preset.ordered && i) item.processFrom = ids.get(preset.predecessors?.[item.type] ?? types[i - 1])
      items[id] = item
      ids.set(item.type, id)
    }
    north = bounds[3] + 2
    fab.bounds[2] = Math.max(fab.bounds[2], bounds[2] + 2)
    fab.bounds[3] = north
  }
  if (recipe.analysis) {
    // Use the authored analysis instruments and their independent indicator references.
    const entries = Object.entries(catalog).filter(([id]) => id.startsWith('instrument-'))
    const [l, n, r, s] = templates.analysis.bounds
    const bounds: Bounds = [l, north, r, north + s - n]
    rooms.analysis = {
      parent: 'cleanroom',
      kind: 'analysis',
      label: '분석 장비',
      finish: 'tile',
      bounds,
      tags: ['analysis'],
    }
    for (const [id, item] of entries)
      items[id] = {
        ...structuredClone(item),
        room: 'analysis',
        pose: [item.pose[0], item.pose[1], north + item.pose[2] - n, item.pose[3]],
      }
    fab.bounds[2] = Math.max(fab.bounds[2], bounds[2] + 2)
    north = bounds[3] + 2
    fab.bounds[3] = north
  }
  for (const [index, line] of recipe.lines.entries()) {
    if (!Object.hasOwn(templates.lines, line.template)) throw Error('생산 라인 종류를 확인하세요.')
    if (index) {
      left = fab.bounds[2]
      floorId = 'cleanroom-' + (index + 1)
      north = 5
      fab = rooms[floorId] = {
        kind: 'cleanroom',
        label: line.name,
        finish: 'tile',
        bounds: [left, -5, left + 12, north],
      }
    } else fab.label = line.name
    const t = templates.lines[line.template]
    const id = 'bay-line-' + (index + 1)
    addBay(id, line.name, t.preset, t.groups, line.template)
    const bayIds = [id]
    if (line.metrology) {
      const met = bayPresets.find((p) => p.id === 'metrology')!
      addBay(
        id + '-metrology',
        line.name + ' 계측',
        met.id,
        met.groups.map((_, i) => i),
        met.id,
      )
      bayIds.push(id + '-metrology')
    }
    office.lines.push({ id: line.id, name: line.name, bayIds })
  }
  // R8 optimizes each independent production network with that line's own demand/cost.
  for (const line of office.lines) {
    const floor = bays[line.bayIds[0]].room
    const roomEntries = Object.entries(rooms).filter(([id, room]) => id === floor || room.parent === floor)
    const lineRooms = Object.fromEntries(roomEntries)
    const section: Office = {
      ...office,
      world: {
        rooms: lineRooms,
        walls: {},
        bays: Object.fromEntries(line.bayIds.map((id) => [id, bays[id]])),
        items: Object.fromEntries(
          Object.entries(items).filter(([, item]) => Object.hasOwn(lineRooms, item.room)),
        ),
      },
    }
    const result = previewOhtOptimization(section)
    if (result.applicable) rooms[floor].ohtRouting = 'process'
  }
}

export function generateOfficeLayout(source: Office, recipe: LayoutRecipe): Office {
  if (
    !recipe.parts.length ||
    ![recipe.meetingRooms, recipe.lounges].every((n) => Number.isSafeInteger(n) && n >= 0)
  )
    throw Error('파트와 공간 수를 확인하세요.')
  const office = structuredClone(source)
  office.world = { rooms: {}, walls: {}, bays: {}, items: {} }
  office.parts = structuredClone(recipe.parts)
  office.lines = []
  const partIds = new Set(office.parts.map((p) => p.id))
  if (!source.parts.some(p => partIds.has(p.id)) && authored.parts.every(p => partIds.has(p.id))) {
    office.routing = {
      ...office.routing,
      defaultPartId: authored.routing.defaultPartId,
      rules: structuredClone(authored.routing.rules) as Office['routing']['rules'],
    }
  }
  if (!partIds.has(office.routing.defaultPartId)) office.routing.defaultPartId = office.parts[0].id
  office.routing.rules = office.routing.rules.filter((r) => partIds.has(r.partId))
  buildOfficeRooms(office, recipe)
  buildFab(office, recipe)
  office.world = repairFabAccess(office, source, { keepPrevious: true }).world
  // Authored activities may name an exact cabinet on the previous floor.
  const selector = (s: string) =>
    !Object.hasOwn(office.world.items, s) && Object.hasOwn(source.world.items, s)
      ? 'type:' + source.world.items[s].type
      : s
  for (const a of Object.values(office.activities)) {
    if (a.main) a.main = selector(a.main)
    a.places = a.places.map(selector)
    for (const indicator of a.indicators ?? []) {
      indicator.at = selector(indicator.at)
      indicator.targets = indicator.targets.map(selector)
    }
  }
  if (source.world.omittedWindowSlots?.length) {
    office.world.omittedWindowSlots = [...source.world.omittedWindowSlots]
    for (const id of office.world.omittedWindowSlots) {
      const manual = source.world.walls[id]
      if (manual?.kind === 'window' && !manual.auto && office.world.rooms[manual.room])
        office.world.walls[id] = structuredClone(manual)
    }
  }
  const result = repairOfficeWindows(office.routing.leaderAgent
    ? placeTeamLeaderDesk(office, office.routing.leaderAgent)
    : office).office
  assertOffice(result)
  return result
}
