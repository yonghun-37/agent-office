import type { Office } from './types.js'
import { assertOffice, assertOfficeShape } from './validate.js'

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
  const office: unknown = structuredClone({
    ...value, schemaVersion: 3, parts: [], lines: [],
    routing: { rules: [], defaultPartId: '', llmFallback: false },
    brand: { companyName: '삼성전자', accent: '#1428A0' },
  })
  assertOfficeShape(office)
  if ('schemaVersion' in value && value.schemaVersion === 1 && office.world.rooms.work?.parent && office.world.rooms.work.kind === 'office')
    office.world.rooms.work.kind = 'work'
  const rooms = Object.entries(office.world.rooms)
  const areaId = (rooms.find(([, r]) => r.kind === 'work') ?? rooms.find(([, r]) => r.kind === 'office'))?.[0]
  if (areaId) {
    const owners = Object.values(office.world.items).flatMap(i => i.deskOwner ? [i.deskOwner] : [])
    office.parts.push({
      id: 'part-1', name: '사무 공간 1', areaId, description: '', color: office.brand.accent,
      memberIds: [...new Set([...memberIds, ...Object.keys(office.avatars), ...owners])], lineIds: [],
    })
    office.routing.defaultPartId = 'part-1'
  }
  office.lines = Object.entries(office.world.bays).map(([id, bay]) => ({ id, name: bay.label, bayIds: [id] }))
  return office
}

export function migrateOffice(value: unknown, memberIds: string[] = []): Office {
  if (value && typeof value === 'object' && 'schemaVersion' in value && (value.schemaVersion === 1 || value.schemaVersion === 2)) {
    const office = upgradeOfficeShape(value, memberIds)
    if (value.schemaVersion === 1) migratePlaceSelectors(office)
    assertOffice(office)
    return office
  }
  assertOffice(value)
  return value
}
