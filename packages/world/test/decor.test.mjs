import test from 'node:test'
import assert from 'node:assert/strict'
import { catalogLayout } from './fixtures/catalog-office.mjs'
import { assertOffice, deriveNavigation, deriveOht, tourPool } from '../dist/index.js'
import {
  placeItems,
  moveItems,
  rotateItems,
  removeItems,
  resizeRoom,
  LayoutHistory,
  duplicateItems,
} from '../dist/decor.js'

test('catalog placement snaps and rebuilds navigation, tour candidates and production ports', () => {
  const office = catalogLayout()
  const layout = placeItems(office, office.world.items['pkg-wire-bonder'], 45.08, 3.1, false)
  const [id] = layout.ids
  const placed = layout.office.world.items[id]
  assert.deepEqual(placed.pose, [45, 0, 3, 0])
  assert.equal(placed.room, 'cleanroom')
  assert.ok(!placed.processFrom)
  assertOffice(layout.office)
  assert.ok(deriveNavigation(layout.office).nodes[id + '/operator'])
  assert.ok(deriveOht(layout.office).nodes.some((n) => n.port === id))
  layout.office.activities.terminal.places = ['tag:pkg']
  assert.ok(tourPool(layout.office, 'terminal').includes(id))
  assert.throws(() => moveItems(layout.office, [id], -14.2, 12, false), /와이어 본더.*겹/)
  assert.equal(office.world.items[id], undefined)
  const free = moveItems(layout.office, [id], 0.13, 0, true)
  assert.equal(free.world.items[id].pose[0], 45.13)
})

test('group transforms and duplication preserve work spots while protecting owned facilities', () => {
  const office = catalogLayout(['agent/engineer'])
  const a = placeItems(office, office.world.items['instrument-histogram'], 45, -4, false)
  const b = placeItems(a.office, office.world.items['instrument-histogram'], 45, 3, false)
  const ids = [...a.ids, ...b.ids]
  const moved = moveItems(b.office, ids, -1, 0, false)
  assert.equal(moved.world.items[ids[1]].pose[0], 44)
  const turned = rotateItems(moved, [ids[0]], -90)
  assert.equal(turned.world.items[ids[0]].pose[3], 270)
  const copies = duplicateItems(turned, ids)
  assert.equal(copies.ids.length, 2)
  assert.equal(
    copies.office.world.items[copies.ids[1]].pose[2] - copies.office.world.items[copies.ids[0]].pose[2],
    7,
  )
  assert.throws(() => removeItems(turned, ['desk-leader']), /책상/)
  assert.throws(() => removeItems(turned, ['instrument-terminal']), /활동/)
  const history = new LayoutHistory(turned)
  history.apply(removeItems(turned, ids))
  assert.equal(history.current.world.items[ids[0]], undefined)
  history.undo()
  assert.deepEqual(history.current, turned)
  history.redo()
  assert.equal(history.current.world.items[ids[1]], undefined)
})

test('room resize updates associated wall segments and rescales meeting furniture when requested', () => {
  const office = catalogLayout()
  office.world.rooms.meeting.scaleTable = true
  const bounds = [...office.world.rooms.meeting.bounds]
  bounds[2] += 0.5
  const next = resizeRoom(office, 'meeting', bounds)
  assertOffice(next)
  assert.equal(next.world.walls['meeting-east-north'].from[0], bounds[2])
  assert.ok(next.world.items['meeting-table'].scale[0] > office.world.items['meeting-table'].scale[0])
  const fitted = resizeRoom(office, 'cleanroom', [0, -10, 10, 10])
  assert.ok(fitted.world.rooms.cleanroom.bounds[3] >= office.world.bays.pkg.bounds[3])
  assert.ok(resizeRoom(office, 'meeting', [-40, -12, -22, -3]).world.rooms.office.bounds[0] <= -40)
})

test('resizing a lounge grows its building; shrinking the building fits all children and bays', () => {
  const office = catalogLayout()
  const b = [...office.world.rooms.lounge.bounds]
  b[0] -= 5
  const grown = resizeRoom(office, 'lounge', b)
  assert.deepEqual(grown.world.rooms.lounge.bounds, b)
  assert.ok(grown.world.rooms.office.bounds[0] <= b[0])
  const fitted = resizeRoom(grown, 'office', [-24, -9, -8, 9])
  assert.ok(fitted.world.rooms.office.bounds[0] <= b[0])
  assertOffice(fitted)
})

test('room copies have independently selectable places, names, furniture and removable walls', async () => {
  const { addSpace, duplicateSpace, renameSpace, removeSpace } = await import('../dist/decor.js')
  const office = catalogLayout()
  const a = addSpace(office, 'meeting', 'office')
  const b = duplicateSpace(a.office, a.id)
  const renamed = renameSpace(b.office, b.id, '협업실')
  const table = Object.entries(renamed.world.items).find(
    ([, i]) => i.room === b.id && i.type === 'meetingTable',
  )
  assert.ok(table)
  renamed.activities.other.places = ['room-type:meeting']
  assert.ok(tourPool(renamed, 'other').includes(table[0]))
  assert.equal(renamed.world.rooms[b.id].label, '협업실')
  assertOffice(renamed)
  const removed = removeSpace(renamed, b.id)
  assert.ok(!removed.world.rooms[b.id] && !removed.world.items[table[0]])
  assertOffice(removed)
})

test('v1 migration preserves authored settings and resolves duplicate eligible instruments by availability', async () => {
  const { migrateOffice, createInterpreter } = await import('../dist/index.js')
  const old = catalogLayout()
  old.schemaVersion = 1
  old.activities.terminal.main = 'instrument-terminal'
  old.display.titles.teamName = '맞춤 사무실'
  const office = migrateOffice(old)
  assert.equal(office.schemaVersion, 4)
  assert.equal(office.display.titles.teamName, '맞춤 사무실')
  assert.equal(old.schemaVersion, 1)
  const i = office.world.items['instrument-terminal']
  office.world.items.second = { ...structuredClone(i), pose: [45, 0, 2, 0] }
  delete office.activities.terminal.owner
  const sim = createInterpreter(office)
  const start = (agent) => ({
    id: agent,
    agent,
    sessionID: agent,
    kind: 'tool.start',
    created: 1,
    tool: 'clickhouse_query', fabContext: true,
  })
  assert.equal(sim.apply(start('a')).assignments[0].place, 'instrument-terminal')
  assert.equal(sim.apply(start('b')).assignments[1].place, 'second')
})

test('a crossed sibling edge offers a geometry correction and preserves the other resized edge', async () => {
  const { resizeConflict } = await import('../dist/decor.js')
  const o = catalogLayout()
  const old = o.world.rooms.meeting.bounds
  const crossed = [old[0] - 1, old[1], old[2] + 1, old[3]]
  const next = resizeRoom(o, 'meeting', crossed)
  const issue = resizeConflict(o, next, 'meeting')
  assert.match(issue.message, /겹/)
  assert.equal(issue.bounds[0], old[0] - 1)
  assert.equal(issue.bounds[2], o.world.rooms.work.bounds[0])
  const corrected = resizeRoom(o, 'meeting', issue.bounds)
  assert.equal(resizeConflict(o, corrected, 'meeting'), undefined)
  assertOffice(corrected)
})

test('duplicating a populated production bay keeps outlying operator spots routable', async () => {
  const { duplicateSpace, removeSpace } = await import('../dist/decor.js')
  const o = catalogLayout()
  const copy = duplicateSpace(o, 'pkg')
  const members = Object.values(copy.office.world.items).filter((i) => i.bay === copy.id)
  assert.equal(members.length, Object.values(o.world.items).filter((i) => i.bay === 'pkg').length)
  assertOffice(copy.office)
  const removed = removeSpace(o, 'cleanroom')
  assert.ok(!removed.world.items.airlock)
  assertOffice(removed)
})

test('room-tag dispatch finds both the default C.PKG bay and its copy', async () => {
  const { duplicateSpace } = await import('../dist/decor.js')
  const { office, id } = duplicateSpace(catalogLayout(), 'pkg')
  office.activities.review = { label: '확인', verb: '확인', zone: 'cleanroom', places: ['room-tag:pkg'] }
  const places = tourPool(office, 'review')
  assert.deepEqual(places.map((place) => office.world.items[place].bay).sort(), ['pkg', id])
  assert.equal(Object.values(office.world.items).filter((item) => item.bay === id).length, 12)
  assertOffice(office)
})

test('room-tag dispatch uses the closest free meeting place from the actor desk', async () => {
  const { addSpace, removeSpace } = await import('../dist/decor.js')
  const { createInterpreter } = await import('../dist/index.js')
  const extra = addSpace(removeSpace(catalogLayout(), 'meeting-2'), 'meeting', 'office')
  const o = extra.office
  const [second, table] = Object.entries(o.world.items).find(([, i]) => i.room === extra.id)
  const first = o.world.items['meeting-table']
  first.workSpots = first.workSpots.slice(0, 1)
  table.workSpots = table.workSpots.slice(0, 1)
  for (const actor of ['alice', 'bea']) {
    o.world.items[actor] = {
      ...o.world.items['desk-query'],
      deskOwner: 'agent/' + actor,
      pose: [...table.pose],
    }
  }
  o.rules.unshift({ match: 'review', activity: 'review' })
  o.activities.review = { label: '회의', verb: '검토', zone: 'office', places: ['room-tag:meeting'] }
  const interpreter = createInterpreter(o)
  const start = (agent) => ({
    id: agent,
    agent,
    sessionID: agent,
    kind: 'tool.start',
    created: 1,
    tool: 'review',
  })
  assert.equal(interpreter.apply(start('alice')).assignments[0].place, second)
  assert.equal(interpreter.apply(start('bea')).assignments[1].place, 'meeting-table')
})

test('each catalog space can be created independently, copied, named, removed and restored from an empty site', async () => {
  const { addSpace, duplicateSpace, renameSpace, removeSpace, spaceKinds, spaceList } =
    await import('../dist/decor.js')
  const base = catalogLayout()
  const empty = removeSpace(removeSpace(base, 'office'), 'cleanroom')
  assert.deepEqual(spaceList(empty), [])
  assertOffice(empty)
  for (const kind of Object.keys(spaceKinds)) {
    const a = addSpace(base, kind, 'office')
    const b = duplicateSpace(a.office, a.id)
    const named = renameSpace(b.office, b.id, '새 구역')
    assert.ok(
      spaceList(named).some((x) => x.id === b.id && x.label === '새 구역'),
      kind,
    )
    const removed = removeSpace(named, b.id)
    assert.ok(
      spaceList(removed).some((x) => x.id === a.id) && !spaceList(removed).some((x) => x.id === b.id),
      kind,
    )
  }
  const restored = addSpace(empty, 'meeting', '', base)
  assertOffice(restored.office)
  assert.ok(
    Object.values(restored.office.world.items).some(
      (i) => i.room === restored.id && i.type === 'meetingTable',
    ),
  )
})

test('shrinking away from the shared wall removes the old air shower', () => {
  const o = catalogLayout()
  o.world.items = { airlock: o.world.items.airlock }
  o.world.bays = {}
  const before = o.world.rooms.cleanroom.bounds
  const edited = resizeRoom(o, 'cleanroom', [before[0] + 3, before[1], before[2], before[3]])
  assert.equal(edited.world.rooms.cleanroom.bounds[0], before[0] + 3)
  assert.equal(edited.world.items.airlock, undefined)
})
