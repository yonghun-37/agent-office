import assert from 'node:assert/strict'
import test from 'node:test'
import { createDefaultOffice, assertOffice, deriveNavigation } from '../dist/index.js'
import { placeShower, prepareFabSave } from '../dist/shower-gates.js'
import { resolveSpaceMove, resolveSpaceResize, spaceList } from '../dist/spaces.js'

function site() {
  const office = createDefaultOffice()
  office.parts = []
  office.lines = []
  office.routing.defaultPartId = ''
  office.routing.rules = []
  office.activities = { other: { label: '작업', verb: '작업', zone: 'office', places: [] } }
  office.rules = []
  office.world = { rooms: {
    office: { ...office.world.rooms.office, bounds: [0, 0, 40, 24] },
    fab: { ...office.world.rooms.cleanroom, bounds: [4, 24, 22, 40] },
  }, items: {}, walls: {}, bays: {} }
  return placeShower(office, createDefaultOffice().world.items.airlock, [10, 24]).office
}

test('moving a FAB six metres east carries the same air shower and gates along the shared wall', () => {
  const before = site()
  const after = resolveSpaceMove(before, 'fab', 6, 0)
  assert.deepEqual(after.world.rooms.fab.bounds, [10, 24, 28, 40])
  for (const [id, i] of Object.entries(before.world.items)) {
    assert.deepEqual(after.world.items[id].pose, [i.pose[0]+6, i.pose[1], i.pose[2], i.pose[3]])
  }
  assertOffice(after)
})

test('an overlapping FAB request finds the nearest adjoining pose and leaves its neighbour in place', () => {
  const before = site()
  const after = resolveSpaceMove(before, 'fab', 6, -5)
  assert.deepEqual(after.world.rooms.office.bounds, before.world.rooms.office.bounds)
  assert.deepEqual(after.world.rooms.fab.bounds, [10, 24, 28, 40])
  assertOffice(after)
})

test('moving the meeting room north edge by half a metre keeps its entry wall attached', () => {
  const before = createDefaultOffice()
  const [west, north, east, south] = before.world.rooms.meeting.bounds
  const after = resolveSpaceResize(before, 'meeting', [west, north - 0.5, east, south])
  assert.deepEqual(after.world.rooms.meeting.bounds, [west, north - 0.5, east, south])
  const entry = after.world.walls['meeting-entry']
  assert.deepEqual(entry.from, [west, north - 0.5])
  assert.deepEqual(entry.to, [west, south])
  assert.deepEqual(entry.openings, [{ at: 5.25, width: 2.5, toRoom: 'office' }])
  assertOffice(after)
})

test('resizing into a neighbour clamps the dragged edge and keeps the room fixture in place', () => {
  const before = site()
  const room = { kind: 'work', label: '작업실', finish: 'tile', parent: 'office' }
  before.world.rooms.a = { ...room, bounds: [3, 6, 9, 13] }
  before.world.rooms.b = { ...room, bounds: [10, 6, 16, 13] }
  before.world.items.bin = { type: 'bin', label: '박스', room: 'a', pose: [7,0,9,0], workSpots: [], capabilities: [], tags: [], oht: false }
  const after = resolveSpaceResize(before, 'a', [3, 6, 11.75, 13])
  assert.deepEqual(after.world.rooms.a.bounds, [3, 6, 10, 13])
  assert.deepEqual(after.world.rooms.b.bounds, before.world.rooms.b.bounds)
  assert.deepEqual(after.world.items.bin, before.world.items.bin)
  assertOffice(after)
})

test('shrinking a room nudges a displaced fixture inside that room', () => {
  const before = site()
  before.world.rooms.a = { kind: 'work', label: '작업실', finish: 'tile', parent: 'office', bounds: [2, 4, 12, 14] }
  before.world.items.bin = { type: 'bin', label: '박스', room: 'a', pose: [11, 0, 7, 0], workSpots: [], capabilities: [], tags: [], oht: false }
  const after = resolveSpaceResize(before, 'a', [2, 4, 9, 14])
  assert.deepEqual(after.world.rooms.a.bounds, [2, 4, 9, 14])
  assert.deepEqual(after.world.items.bin.pose, [8.5, 0, 7, 0])
  assert.equal(after.world.items.bin.room, 'a')
  assertOffice(after)
})

test('two authored showers retain their identities, positions and gate pairs through save', () => {
  const first = site()
  const template = Object.values(first.world.items).find(i => i.capabilities.includes('gown'))
  const before = placeShower(first, template, [18, 24]).office
  const after = resolveSpaceMove(before, 'fab', 3, 0)
  const saved = prepareFabSave(after, before)
  assert.deepEqual(saved.world.items, after.world.items)
  for (const [id, item] of Object.entries(before.world.items))
    assert.equal(after.world.items[id].pose[0], item.pose[0] + 3)
})

test('resize clears a neighbouring freestanding fixture without moving it', () => {
  const before = site()
  before.world.rooms.a = { kind: 'work', label: '작업실', finish: 'tile', parent: 'office', bounds: [3, 6, 9, 13] }
  before.world.items.bin = { type: 'bin', label: '박스', room: 'office', pose: [10, 0, 9, 0], workSpots: [], capabilities: [], tags: [], oht: false }
  const after = resolveSpaceResize(before, 'a', [3, 6, 11, 13])
  assert.deepEqual(after.world.rooms.a.bounds, [3, 6, 9.5, 13])
  assert.deepEqual(after.world.items.bin, before.world.items.bin)
})

test('a shrinking floor shifts an enclosed room and nudges displaced loose furniture outside it', () => {
  const before = site()
  before.world.rooms.a = { kind: 'work', label: '작업실', finish: 'tile', parent: 'fab', bounds: [14, 28, 21, 35] }
  before.world.items.bin = { type: 'bin', label: '박스', room: 'fab', pose: [13,0,32,0], workSpots: [], capabilities: [], tags: [], oht: false }
  const after = resolveSpaceResize(before, 'fab', [4, 24, 18, 40])
  assert.deepEqual(after.world.rooms.fab.bounds, [4, 24, 18, 40])
  assert.deepEqual(after.world.rooms.a.bounds, [11, 28, 18, 35])
  assert.deepEqual(after.world.items.bin.pose, [10.5, 0, 32, 0])
  assertOffice(after)
})

test('an impossible room shrink clamps to the size of its fixture', () => {
  const before = site()
  before.world.rooms.a = { kind: 'work', label: '작업실', finish: 'tile', parent: 'office', bounds: [2, 4, 12, 14] }
  before.world.items.bin = { type: 'bin', label: '박스', room: 'a', pose: [8, 0, 9, 0], footprint: [-3,-3,3,3], workSpots: [], capabilities: [], tags: [], oht: false }
  const snapshot = structuredClone(before)
  const after = resolveSpaceResize(before, 'a', [2, 4, 5, 14])
  assert.deepEqual(after.world.rooms.a.bounds, [2, 4, 8, 14])
  assertOffice(after)
  assert.deepEqual(before, snapshot)
})


test('a detached FAB drop reconnects at the nearest shared edge and retains the office-to-machine route', () => {
  const before = site()
  before.world.items.machine = { type: 'metrology', label: '계측기', room: 'fab', pose: [12, 0, 36, 0], tags: [], capabilities: ['inspect'], oht: false,
    workSpots: [{ id: 'operator', offset: [0, 0, 1], yawDeg: 180, use: 'work' }] }
  const after = resolveSpaceMove(before, 'fab', 4, 5)
  assert.deepEqual(after.world.rooms.fab.bounds, [8, 24, 26, 40])
  const path = deriveNavigation(after).route('entrance/inside', 'machine/operator')
  assert.ok(path.includes('airlock-1/entry') && path.includes('airlock-1/exit'))
  assertOffice(after)
})

test('a short authored pane and its door reseat along the resized perimeter', () => {
  const before = site()
  before.world.walls.pane = { room: 'fab', kind: 'window', from: [18, 40], to: [21, 40],
    openings: [{ at: 1.5, width: 1, toRoom: 'fab' }] }
  const after = resolveSpaceResize(before, 'fab', [4, 24, 18, 40])
  assert.deepEqual(after.world.walls.pane, { ...before.world.walls.pane, from: [15, 40], to: [18, 40] })
  assertOffice(after)
})

test('the same shower follows a FAB group when the shared wall transfers to its other building', () => {
  const before = site()
  before.world.rooms.office.bounds[2] = 20
  before.world.rooms.second = { ...before.world.rooms.fab, label: '두 번째 FAB', bounds: [22, 24, 40, 40] }
  const group = spaceList(before).find(s => s.kind === 'fab-group')
  const after = resolveSpaceMove(before, group.id, -22, 0)
  assert.deepEqual(after.world.rooms.fab.bounds, [-18, 24, 0, 40])
  assert.deepEqual(Object.keys(after.world.items).sort(), Object.keys(before.world.items).sort())
  assert.equal(after.world.items['airlock-1-gate-exit'].room, 'second')
  assertOffice(after)
})

test('resizing a meeting table nudges a loose cabinet that remains inside the meeting room', () => {
  const before = site()
  before.world.rooms.meeting = { kind: 'meeting', label: '회의실', finish: 'carpet',
    parent: 'office', bounds: [2, 4, 12, 14], scaleTable: true }
  const cabinet = { type: 'cabinet', label: '캐비닛', room: 'meeting', pose: [10.5, 0, 9, 0],
    workSpots: [], capabilities: [], tags: [], oht: false }
  before.world.items.cabinet = cabinet
  before.world.items.table = { ...cabinet, type: 'meetingTable', pose: [7, 0, 9, 0], footprint: [-1, -1, 1, 1] }
  const after = resolveSpaceResize(before, 'meeting', [2, 4, 22, 14])
  assert.deepEqual(after.world.items.table.pose, [12, 0, 9, 0])
  assert.deepEqual(after.world.items.table.scale, [2, 1, 1])
  assert.deepEqual(after.world.items.cabinet.pose, [9.5, 0, 9, 0])
  assert.equal(after.world.items.cabinet.room, 'meeting')
  assertOffice(after)
})
