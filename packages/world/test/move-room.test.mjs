import assert from 'node:assert/strict'
import test from 'node:test'
import * as decor from '../dist/decor.js'
import { assertOffice, assignPartDesks, createDefaultOffice, deriveNavigation } from '../dist/index.js'
import { furnishPod } from '../dist/part-pods.js'

function fixture() {
  const office = createDefaultOffice()
  const part = office.parts.find(p => p.id === 'cpkg')
  part.memberIds = ['lead', 'data', 'process', 'quality', 'equipment'].map(id => 'agent/cpkg-' + id)
  part.leadAgent = part.memberIds[0]
  return { office: assignPartDesks(office, 'reconcile'), area: part.areaId }
}

test('moveRoom translates a whole pod and its derived positions in one undoable step', () => {
  const { office, area } = fixture()
  const { rooms, items, walls } = office.world
  const [x, z, right] = rooms[area].bounds
  const ownedWall = { room: area, from: [x, z], to: [right, z], kind: 'glass',
    openings: [{ at: 4, width: 1.4, toRoom: 'office' }] }
  const sign = { room: area, label: '파트 표지', type: 'sign', pose: [x + 1, 0, z + 1, 90],
    capabilities: [], workSpots: [], tags: [], oht: false }
  const moved = decor.moveRoom(office, area, 0.23, 0)
  const history = new decor.LayoutHistory(office)
  history.apply(moved)
  assert.deepEqual(moved.world.rooms[area], { ...rooms[area],
    bounds: [x + 0.25, z, right + 0.25, rooms[area].bounds[3]] })
  assert.equal(moved.world.rooms[area].podSeats, 5)
  const desks = Object.entries(items).filter(([, item]) => item.room === area && item.deskOwner)
  assert.equal(desks.length, 5)
  const oldNav = deriveNavigation(office), newNav = deriveNavigation(moved)
  for (const [id, item] of Object.entries(items).filter(([, item]) => item.room === area))
    assert.deepEqual(moved.world.items[id], { ...item, pose: [item.pose[0] + 0.25, ...item.pose.slice(1)] })
  for (const [id, item] of desks) {
    const spot = id + '/' + item.workSpots[0].id
    assert.ok(Math.abs(newNav.nodes[spot][0] - oldNav.nodes[spot][0] - 0.25) < 1e-8)
  }
  const reloaded = assignPartDesks(moved, 'reconcile')
  assert.equal(reloaded.world.rooms[area].podSeats, 5)
  history.undo()
  assert.equal(history.current, office)
  assert.equal(history.canUndo, false)
  history.redo()
  assert.equal(history.current, moved)

  walls['test-wall'] = ownedWall
  items['test-sign'] = sign
  rooms[area].podSeats = 'custom'
  const next = decor.moveRoom(office, area, 0.25, 0)
  assert.deepEqual(next.world.walls['test-wall'], {
    ...ownedWall, from: [x + 0.25, z], to: [right + 0.25, z],
  })
  assert.deepEqual(next.world.items['test-sign'].pose, [sign.pose[0] + 0.25, 0, z + 1, 90])
  assert.equal(next.world.rooms[area].podSeats, 'custom')
})

test('moveRoom rejects reserved floors and leaving the parent without changing the layout', () => {
  const { office, area } = fixture()
  const [x, z] = office.world.rooms[area].bounds
  const snapshot = structuredClone(office)
  assert.throws(() => decor.moveRoom(office, area, -100, 0), /사무실 바닥/)
  assert.deepEqual(office, snapshot)

  for (const [id, kind] of [['neighbour', 'meeting'], ['aisle', 'corridor'], ['lobby', 'entrance'], ['fab', 'cleanroom']]) {
    const blocked = structuredClone(office)
    blocked.world.rooms[id] = { parent: 'office', label: id, kind, finish: 'tile', bounds: [x + 9, z, x + 11, z + 2] }
    assert.throws(() => decor.moveRoom(blocked, area, 0.25, 0), new RegExp(id + '.*겹'))
  }
  assert.equal(decor.moveRoom(office, area, 0.1, 0), office)
})

test('saving an automatic pod beside a shallower pod preserves both floor plans', () => {
  const { office, area } = fixture()
  const [first, second] = office.parts
  const { rooms } = office.world
  office.world = { rooms: {
    office: { ...rooms.office, bounds: [0, 0, 32, 32] },
    [first.areaId]: { ...rooms[first.areaId], bounds: [3, 3, 12, 14.45] },
    [second.areaId]: { ...rooms[second.areaId], bounds: [19, 7.95, 28, 17.95] },
  }, items: {}, bays: {}, walls: {} }
  office.lines = []
  office.routing.rules = []
  for (const part of office.parts) part.lineIds = []
  for (const activity of Object.values(office.activities)) {
    delete activity.main
    delete activity.indicators
    activity.places = []
  }
  furnishPod(office, first)
  furnishPod(office, second)
  const moved = decor.moveRoom(office, area, 0, 3.5)
  const saved = assignPartDesks(moved, 'reconcile')
  assert.deepEqual(saved.world.rooms, moved.world.rooms)
})

test('moveRoom rejects a drop that cuts the office route to a fab-owned airlock', () => {
  const office = createDefaultOffice()
  const { rooms, items } = office.world
  office.world = {
    rooms: {
      office: { ...rooms.office, bounds: [0, 0, 15, 10] },
      cleanroom: { ...rooms.cleanroom, bounds: [15, 0, 30, 10] },
      work: { ...rooms['part-cpkg'], bounds: [3.25, 5, 4.25, 10] },
    },
    bays: {},
    walls: {
      fixed: { room: 'office', from: [9.5, 0], to: [9.5, 4.8], kind: 'glass', openings: [] },
      moving: { room: 'work', from: [3.5, 5], to: [3.5, 10], kind: 'glass', openings: [] },
    },
    items: {
      desk: { room: 'office', type: 'workstation', label: '책상', pose: [1, 0, 2, 0],
        workSpots: [{ id: 'operator', use: 'work', offset: [0, 0, 0.96], yawDeg: 180 }],
        tags: [], capabilities: [], oht: false },
      airlock: { ...items.airlock, room: 'cleanroom', pose: [15, 0, 2, 0] },
      'airlock-gate-entry': { ...items['airlock-gate-entry'], pose: [11.166, 0, 2, 270] },
      'airlock-gate-exit': { ...items['airlock-gate-exit'], pose: [18.2, 0, 2, 90] },
    },
  }
  office.parts = []
  office.lines = []
  office.rules = []
  office.routing = { defaultPartId: '', rules: [], llmFallback: false }
  office.activities = { other: { label: '작업', verb: '작업', zone: 'office', places: [] } }
  assertOffice(office)
  assert.throws(() => decor.moveRoom(office, 'work', 6, 0), /보행 통로/)
})

test('moveRoom retains a meeting room table scale and regenerates its enclosure', () => {
  const { office } = fixture()
  const meeting = office.world.rooms.meeting
  meeting.scaleTable = true
  const [id, table] = Object.entries(office.world.items)
    .find(([, item]) => item.room === 'meeting' && item.type === 'meetingTable')
  const moved = decor.moveRoom(office, 'meeting', -0.25, 0)
  assert.deepEqual(moved.world.items[id], { ...table, pose: [table.pose[0] - 0.25, ...table.pose.slice(1)] })
  const right = moved.world.rooms.meeting.bounds[2]
  assert.ok(Object.values(moved.world.walls).some(wall => wall.room === 'meeting' &&
    wall.generatedEnclosure && wall.from[0] === right && wall.to[0] === right))
})

test('a wall opening reaching an endpoint remains valid after translation', () => {
  const office = createDefaultOffice()
  const x = -14.97, right = -14.06, width = right - x
  office.world.walls.edge = { room: 'part-spkg', from: [x, -10], to: [right, -10],
    kind: 'glass', openings: [{ at: width / 2, width, toRoom: 'office' }] }
  assertOffice(office)
  assertOffice(decor.moveRoom(office, 'part-spkg', -1.5, 0))
})
