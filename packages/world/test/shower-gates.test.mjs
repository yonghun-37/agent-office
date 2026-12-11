import test from 'node:test'
import assert from 'node:assert/strict'
import * as world from '../dist/index.js'
import { addSpace, moveItems, placeItems, removeItems, removeSpace, resizeSpace, rotateItems } from '../dist/decor.js'
import { transform } from '../dist/geometry.js'

function fixture() {
  const office = world.createDefaultOffice()
  const shower = { ...office.world.items.airlock, room: 'office', pose: [0, 0, 0, 0] }
  delete shower.omittedGateSides
  office.world = {
    rooms: {
      office: { label: '사무실', kind: 'office', finish: 'tile', bounds: [-20,-16,0,16] },
      fab: { label: '팹', kind: 'cleanroom', finish: 'tile', bounds: [0,-16,20,16] },
    },
    bays: {}, walls: {}, items: { shower },
  }
  office.parts = []
  office.lines = []
  office.routing = { rules: [], llmFallback: false, defaultPartId: '' }
  office.rules = []
  office.activities = { other: { label:'기타', verb:'확인', zone:'office', places:[] } }
  return office
}
const linked = (o, id) => Object.entries(o.world.items).filter(([, i]) => i.gateFor === id)
test('catalog and gowning space install a linked badge lane on both approaches', () => {
  const base = fixture()
  for (const placement of [() => placeItems(base, base.world.items.shower, -1, 7, false),
                            () => addSpace(base, 'gowning', 'office')]) {
    const edit = placement()
    const id = edit.ids?.[0] ?? edit.id
    const gates = linked(edit.office, id)
    assert.equal(gates.length, 2)
    assert.deepEqual(gates.map(([, g]) => g.room).sort(), ['fab','office'])
    assert.deepEqual(gates.map(([, g]) => g.gateSide).sort(), ['entry','exit'])
    world.assertOffice(edit.office)
  }
})
test('a move and rotation carry both gate poses; explicit removal survives migration', () => {
  const start = world.repairOfficeWindows(world.repairShowerGates(fixture()).office).office
  const ids = linked(start, 'shower').map(([id]) => id)
  const moved = moveItems(start, ['shower', ...ids], 0.32, 4, true)
  const rotated = rotateItems(moved, ['shower', ...ids], 15)
  for (const id of ids) {
    const initial = start.world.items[id].pose
    const expected = transform(initial.slice(0,3), [0,0,4,15])
    const actual = rotated.world.items[id].pose
    assert.ok(Math.hypot(actual[0] - expected[0], actual[2] - expected[2]) < 1e-4)
    assert.equal(actual[3], (initial[3] + 15) % 360)
  }
  world.assertOffice(rotated)
  const partial = removeItems(rotated, [ids[0]])
  assert.deepEqual(world.migrateOffice(partial), partial)
  assert.equal(linked(partial, 'shower').length, 1)
  const restored = world.repairShowerGates(partial, undefined, { restoreOmitted: true })
  assert.equal(restored.added.length, 1)
  assert.equal(restored.office.world.items.shower.omittedGateSides, undefined)
  world.assertOffice(restored.office)
  for (const deleted of [removeItems(partial, ['shower']), removeSpace(partial, 'shower')]) {
    assert.equal(linked(deleted, 'shower').length, 0)
    assert.ok(!deleted.world.items.shower)
  }
})
test('migration fills available sides once and reports a blocked approach without modifying the input', () => {
  const old = fixture()
  old.world.walls.block = { room: 'fab', kind: 'glass', from:[3,-5], to:[3,5], openings:[] }
  const edit = world.repairShowerGates(old)
  assert.equal(edit.added.length, 1)
  assert.match(edit.warnings.join(' '), /팹|클린룸/)
  assert.equal(linked(old, 'shower').length, 0)
  assert.equal(world.repairShowerGates(edit.office).office, edit.office)
  assert.equal(linked(world.migrateOffice(old), 'shower').length, 1)
  delete old.world.walls.block
  const migrated = world.migrateOffice(old)
  assert.equal(linked(migrated, 'shower').length, 2)
  assert.deepEqual(world.migrateOffice(migrated), migrated)
})

test('invalid or duplicate gate links are rejected, and deleting a floor removes its companion gates', () => {
  const { office } = world.repairShowerGates(fixture())
  for (const change of [
    o => { delete o.world.items['shower-gate-entry'].gateSide },
    o => { o.world.items['shower-gate-entry'].gateFor = 'missing' },
    o => { o.world.items.duplicate = o.world.items['shower-gate-entry'] },
  ]) {
    const bad = structuredClone(office)
    change(bad)
    assert.throws(() => world.assertOffice(bad), /gate/)
  }
  const removed = removeSpace(office, 'fab')
  assert.equal(Object.values(removed.world.items).length, 0)
  world.assertOffice(removed)
})

test('the shared wall opening follows shower rotation and closes on group deletion', () => {
  const base = world.repairShowerGates(fixture()).office
  const upperEdge = office => world.siteAccess(office).barriers.find(b => b[1] > 0)?.[1]
  const before = upperEdge(base)
  const rotated = rotateItems(base, ['shower'], 30)
  assert.ok(upperEdge(rotated) > before + 0.15)
  const removed = removeItems(rotated, ['shower'])
  assert.ok(world.siteAccess(removed).barriers.some(([x,z,r,s]) => x < 0 && r > 0 && z < 0 && s > 0))
})

test('repair leaves the reader out when its wings would isolate an existing work spot', () => {
  const office = fixture()
  office.world.rooms.office.bounds = [-20, -1.12, 0, 1.12]
  for (const [id, x] of [['outer', -8], ['inner', -1.5]]) {
    office.world.items[id] = {
      type: 'marker', room: 'office', label: id, tags: [], capabilities: [], oht: false, pose: [x,0,id === 'inner' ? 0.85 : 0,0],
      workSpots: [{ id: 'work', use: 'work', yawDeg: 0, offset: [0,0,0] }],
    }
  }
  world.assertOffice(office)
  const repaired = world.repairShowerGates(office)
  assert.deepEqual(repaired.added, ['shower-gate-exit'])
  assert.match(repaired.warnings.join(' '), /동선/)
  world.assertOffice(repaired.office)
})

test('v1 file import adds paired gates after resolving the authored shower work spots', () => {
  const converted = world.officeFromLegacy({})
  assert.deepEqual(linked(converted, 'airlock').map(([, gate]) => gate.gateSide).sort(), ['entry', 'exit'])
  world.assertOffice(converted)
})

test('repair preserves an existing OHT dock alongside the shower', () => {
  const office = fixture()
  office.world.rooms.fab.ohtRouting = 'process'
  office.world.items.stocker = {
    type: 'stocker', room: 'fab', label: '스토커', tags: [], capabilities: [], oht: true,
    pose: [5.5, 0, 1.5, 0], workSpots: [], footprint: [-0.5, -0.5, 0.5, 0.5],
  }
  world.assertOffice(office)
  const repaired = world.repairShowerGates(office)
  assert.deepEqual(repaired.added, ['shower-gate-entry'])
  assert.match(repaired.warnings.join(' '), /OHT/)
  world.assertOffice(repaired.office)
})

test('FAB resize relocates the gate pair when its old position blocks an OHT dock', () => {
  const office = fixture()
  office.world.rooms.fab.ohtRouting = 'process'
  office.world.items.stocker = {
    type: 'stocker', room: 'fab', label: '스토커', tags: [], capabilities: [], oht: true,
    pose: [5.5, 0, 1.5, 0], workSpots: [], footprint: [-0.5, -0.5, 0.5, 0.5],
  }
  const edited = resizeSpace(office, 'fab', [0,-16,20,17])
  assert.equal(linked(edited, 'shower').length, 2)
  assert.notEqual(edited.world.items.shower.pose[2], 0)
  world.assertOffice(edited)
})
