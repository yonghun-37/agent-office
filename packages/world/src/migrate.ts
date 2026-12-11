import { repairOfficeWindows } from './office-windows.js'
import { repairShowerGates } from './shower-gates.js'
import { addPartMember, nextMemberPart, removePartMember, routingMode } from './routing.js'
import { addSpace } from './spaces.js'
import { assignPartDesks } from './layout.js'
import type { Office } from './types.js'
import { assertOffice, assertLegacyOfficeShape, assertOfficeShape } from './validate.js'

// Exact authored places retain their membership when several items already have
// the same type. Furniture copied from one of those places inherits its tag.
export function migratePlaceSelectors(office: Office) {
  for (const room of Object.values(office.world.rooms)) room.tags ??= [room.kind]
  for (const [id, bay] of Object.entries(office.world.bays)) bay.tags ??= [id]
  const items = office.world.items
  const counts = new Map<string, number>()
  for (const item of Object.values(items)) counts.set(item.type, (counts.get(item.type) ?? 0) + 1)
  const selector = (s: string) => {
    if (!Object.hasOwn(items, s)) return s
    const item = items[s]
    if (counts.get(item.type) === 1) return 'type:' + item.type
    const tag = 'place/' + s
    if (!item.tags.includes(tag)) item.tags.push(tag)
    return 'tag:' + tag
  }
  for (const a of Object.values(office.activities)) {
    if (a.main) a.main = selector(a.main)
    a.places = a.places.map(selector)
  }
}

export type PreviousOffice = Omit<Office, 'parts' | 'lines' | 'routing' | 'brand' | 'schemaVersion'> & { schemaVersion: 2 }

// Legacy conversion finishes its rotated work spots after upgrading the document.
export function upgradeOfficeShape(value: object, memberIds: string[] = []): Office {
  const previous: unknown = structuredClone({
    ...value, schemaVersion: 3, parts: [], lines: [],
    routing: { rules: [], defaultPartId: '', mode: 'rules-only' },
    brand: { companyName: '삼성전자', accent: '#1428A0' },
  })
  assertLegacyOfficeShape(previous)
  const office: Office = { ...previous, schemaVersion: 4 }
  if ('schemaVersion' in value && value.schemaVersion === 1 && office.world.rooms.work?.parent && office.world.rooms.work.kind === 'office')
    office.world.rooms.work.kind = 'work'
  const rooms = Object.entries(office.world.rooms)
  const areaId = (rooms.find(([, r]) => r.kind === 'work') ?? rooms.find(([, r]) => r.kind === 'office'))?.[0]
  if (areaId) {
    office.parts.push({
      id: 'part-1', name: '사무 공간 1', areaId, description: '', color: office.brand.accent,
      memberIds: [...new Set(memberIds)], lineIds: [],
    })
    office.routing.defaultPartId = 'part-1'
  }
  office.lines = Object.entries(office.world.bays).map(([id, bay]) => ({ id, name: bay.label, bayIds: [id] }))
  return reconcileReferences(office, memberIds)
}

type AgentRename = { from: string; to: string }

// Only native project sources establish residency. A matching display name or
// an observed event from a built-in agent does not reserve a seat.
function reconcileReferences(office: Office, memberIds: string[], rename?: AgentRename): Office {
  const roster = new Set(memberIds)
  const resolve = (id: string) => {
    const next = rename?.from === id ? rename.to : id
    return roster.has(next) ? next : undefined
  }
  const priorLeader = office.routing.leaderAgent
  if (priorLeader) {
    const leader = resolve(priorLeader)
    if (leader) office.routing.leaderAgent = leader
    else delete office.routing.leaderAgent
  }
  office.routing.mode = routingMode(office)
  // Preserve the old preference until there is a leader to replace it.
  if (office.routing.leaderAgent || office.routing.llmFallback !== true) delete office.routing.llmFallback
  for (const item of Object.values(office.world.items)) {
    const prior = item.deskOwner
    if (!prior) continue
    const owner = resolve(prior)
    if (prior !== owner) {
      const displayName = office.avatars[prior]?.displayName
      const oldLabel = (displayName ?? prior.split('/').slice(1).join('/')) + ' 책상'
      if (item.label === oldLabel)
        item.label = owner ? (displayName ?? owner.slice('agent/'.length)) + ' 책상' : '업무 책상'
    }
    if (owner) item.deskOwner = owner
    else delete item.deskOwner
  }
  for (const [id, look] of Object.entries(office.avatars)) {
    const next = resolve(id)
    if (next !== id) {
      delete office.avatars[id]
      if (next) office.avatars[next] = look
    }
  }
  for (const activity of Object.values(office.activities)) {
    if (!activity.owner) continue
    const owner = resolve(activity.owner)
    if (owner) activity.owner = owner
    else delete activity.owner
  }
  if ([...roster].some(id => id !== office.routing.leaderAgent) && !office.parts.length)
    office = addSpace(office, 'work', '').office
  const assigned = new Set<string>()
  for (const part of office.parts) {
    part.memberIds = part.memberIds.flatMap(id => {
      const next = resolve(id)
      if (!next || next === office.routing.leaderAgent) return []
      assigned.add(next)
      return [next]
    })
    if (part.leadAgent) {
      const lead = resolve(part.leadAgent)
      if (lead && lead !== office.routing.leaderAgent) part.leadAgent = lead
      else removePartMember(office, part, part.leadAgent)
    }
  }
  for (const id of roster) {
    if (assigned.has(id) || id === office.routing.leaderAgent) continue
    const part = nextMemberPart(office)
    if (part) addPartMember(office, part, id)
  }
  return office
}

export function reconcileOfficeAgents(office: Office, memberIds: string[], rename?: AgentRename): Office {
  const next = reconcileReferences(structuredClone(office), memberIds, rename)
  return assignPartDesks(next, 'reconcile')
}

function repairLayout(office: Office) {
  return repairOfficeWindows(repairShowerGates(office).office).office
}

export function migrateOffice(value: unknown, memberIds?: string[]): Office {
  if (value && typeof value === 'object' && 'schemaVersion' in value) {
    if (value.schemaVersion === 1 || value.schemaVersion === 2) {
      const office = upgradeOfficeShape(value, memberIds)
      if (value.schemaVersion === 1) migratePlaceSelectors(office)
      return assignPartDesks(repairLayout(office), 'reconcile')
    }
    if (value.schemaVersion === 3) {
      assertLegacyOfficeShape(value)
      return reconcileOfficeAgents(repairLayout({ ...value, schemaVersion: 4 }), memberIds ?? [])
    }
  }
  if (memberIds) {
    assertOfficeShape(value)
    return reconcileOfficeAgents(repairLayout(value), memberIds)
  }
  assertOfficeShape(value)
  const layout = repairLayout(value)
  const repaired = { ...layout, routing: { ...layout.routing, mode: routingMode(layout) } }
  if (repaired.routing.leaderAgent || repaired.routing.llmFallback !== true) delete repaired.routing.llmFallback
  assertOffice(repaired)
  return repaired
}
