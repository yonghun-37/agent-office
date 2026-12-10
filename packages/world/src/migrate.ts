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

export function migrateOffice(value: unknown): Office {
  if (value && typeof value === 'object' && 'schemaVersion' in value && value.schemaVersion === 1) {
    const office = structuredClone({ ...value, schemaVersion: 2 })
    assertOfficeShape(office)
    if (office.world.rooms.work?.kind === 'office' && office.world.rooms.work.parent)
      office.world.rooms.work.kind = 'work'
    migratePlaceSelectors(office)
    assertOffice(office)
    return office
  }
  assertOffice(value)
  return value
}
