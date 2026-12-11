import test from 'node:test'
import assert from 'node:assert/strict'
import * as decor from '../dist/decor.js'
import { assertOffice, createDefaultOffice, defaultLayoutRecipe, deriveNavigation, deriveOht, generateOfficeLayout } from '../dist/index.js'
import { ohtRoute } from '../dist/oht-optimize.js'

const gowns = office => Object.entries(office.world.items).filter(([, item]) => item.capabilities.includes('gown'))
const gates = (office, shower) => Object.values(office.world.items).filter(item => item.gateFor === shower)
const shift = (pose, dx, dz) => [pose[0] + dx, pose[1], pose[2] + dz, pose[3]]
const boundsAt = (bounds, dx, dz) => bounds.map((value, i) => value + (i % 2 ? dz : dx))

test('FAB move carries the building, line, stocker, signs, walls and rail docks in one undo step', () => {
  const office = createDefaultOffice()
  const { bays, items, walls } = office.world
  bays['bay-line-1'].signPose = [5, 1, 38, 90]
  walls.fabWall = { room: 'cleanroom', kind: 'glass', from: [24, 50], to: [25, 50], openings: [] }
  const fabRooms = new Set(['cleanroom', 'analysis'])
  const moved = decor.moveRoom(office, 'cleanroom', 0, 4.1)
  for (const id of fabRooms) assert.deepEqual(moved.world.rooms[id].bounds, boundsAt(office.world.rooms[id].bounds, 0, 4))
  assert.equal(moved.world.rooms['cleanroom-2'], office.world.rooms['cleanroom-2'])
  for (const [id, item] of Object.entries(items))
    if (fabRooms.has(item.room) && !item.gateFor) assert.deepEqual(moved.world.items[id].pose, shift(item.pose, 0, 4))
  assert.deepEqual(moved.world.bays['bay-line-1'].signPose, [5, 1, 42, 90])
  assert.deepEqual(moved.world.bays['bay-line-1'].bounds, boundsAt(bays['bay-line-1'].bounds, 0, 4))
  assert.deepEqual(moved.world.walls.fabWall.from, [24, 54])
  const oldDocks = deriveOht(office).nodes.filter(n => n.port && fabRooms.has(items[n.port].room))
  const newDocks = deriveOht(moved).nodes.filter(n => n.port && fabRooms.has(items[n.port].room))
  assert.deepEqual(newDocks.map(n => n.port).sort(), oldDocks.map(n => n.port).sort())
  for (const n of oldDocks) {
    const p = newDocks.find(d => d.port === n.port).position
    assert.ok(Math.abs(p[2] - n.position[2] - 4) < 1e-8)
  }
  assert.deepEqual(moved.lines, office.lines)
  assert.deepEqual(moved.parts, office.parts)
  assertOffice(moved)
  const [[id, shower]] = gowns(moved)
  assert.equal(id, 'airlock')
  assert.ok(shower.pose[2] > -1 && shower.pose[2] < 3)
  assert.deepEqual(gates(moved, id).map(i => i.room).sort(), ['cleanroom', 'office'])
  const [machine, item] = Object.entries(moved.world.items).find(([, i]) => i.bay === 'bay-line-1' && i.workSpots.length)
  const path = deriveNavigation(moved).route('entrance/inside', machine + '/' + item.workSpots[0].id)
  assert.ok(path.includes(id + '/entry') && path.includes(id + '/exit'))
  const history = new decor.LayoutHistory(office)
  history.apply(moved)
  history.undo()
  assert.equal(history.current, office)
  assert.equal(history.canUndo, false)
  history.redo()
  assert.equal(history.current, moved)
})

test('FAB move rejects overlap and detachment, and moves the adjacent FABs together', () => {
  const office = createDefaultOffice()
  const snapshot = structuredClone(office)
  assert.throws(() => decor.moveRoom(office, 'cleanroom', -1, 0), /겹칩니다/)
  assert.throws(() => decor.moveRoom(office, 'cleanroom', 0, 30), /맞닿/)
  assert.throws(() => decor.moveRoom(office, 'cleanroom-2', 1, 0), /연결/)
  assert.deepEqual(office, snapshot)
  const group = decor.spaceList(office).find(space => space.label === 'FAB 전체')
  assert.ok(group && decor.canMoveRoom(office, group.id))
  const moved = decor.moveRoom(office, group.id, 0, -2)
  assert.deepEqual(moved.world.rooms.cleanroom.bounds, [0, -7, 46, 52.25])
  assert.deepEqual(moved.world.rooms['cleanroom-2'].bounds, [46, -7, 92, 20.25])
  assertOffice(moved)
})

test('line move reroutes its OHT segment and rejects other bays, aisles, and leaving the FAB', () => {
  const office = createDefaultOffice()
  const id = 'bay-line-1'
  const bay = office.world.bays[id]
  bay.ohtRouting = 'process'
  const moved = decor.moveRoom(office, id, 0.25, 1)
  assert.deepEqual(moved.world.bays[id].bounds, boundsAt(bay.bounds, 0.25, 1))
  for (const [key, item] of Object.entries(office.world.items))
    if (item.bay === id) assert.deepEqual(moved.world.items[key].pose, shift(item.pose, 0.25, 1))
  const network = deriveOht(moved)
  const docks = network.nodes.filter(n => n.port && moved.world.items[n.port].bay === id)
  assert.ok(docks.length > 1)
  for (const { port } of docks.slice(1)) assert.ok(ohtRoute(network, docks[0].port, port).length > 1)
  assertOffice(moved)
  const blocked = structuredClone(office)
  blocked.world.bays.other = { ...bay, label: '옆 라인', bounds: [4, 35, 8, 37] }
  blocked.world.rooms.aisle = { kind: 'corridor', parent: 'cleanroom', label: '통로', finish: 'tile', bounds: [44, 37, 46, 52.25] }
  assert.throws(() => decor.moveRoom(blocked, id, 0, -0.25), /옆 라인/)
  assert.throws(() => decor.moveRoom(blocked, id, 0.25, 0), /통로/)
  assert.throws(() => decor.moveRoom(office, id, 0, 8), /팹 바닥/)
})

test('adding a FAB creates a gate pair, keeps the existing shower and drops a stale passage after resize', () => {
  const office = createDefaultOffice()
  const added = decor.addSpace(office, 'cleanroom', 'office')
  const extra = gowns(added.office).find(([id]) => id !== 'airlock')
  assert.deepEqual(added.office.world.items.airlock, office.world.items.airlock)
  const group = decor.spaceList(added.office).find(space => space.label === 'FAB 전체')
  assert.ok(group)
  const groupMove = decor.moveRoom(added.office, group.id, 0, -1)
  assert.deepEqual(groupMove.world.rooms[added.id], added.office.world.rooms[added.id])
  assert.equal(gates(added.office, extra[0]).length, 2)
  assert.equal(gates(added.office, extra[0]).find(i => i.gateSide === 'exit').room, added.id)
  const oldBounds = office.world.rooms.cleanroom.bounds
  const resized = decor.resizeSpace(added.office, 'cleanroom', [0, 3, oldBounds[2], oldBounds[3]])
  assert.deepEqual(gowns(resized), [extra])
  assert.ok(!gates(resized, 'airlock').length)
})

test('the wizard keeps a user-adjusted shower and reinstalls both readers on the same face', () => {
  const office = createDefaultOffice()
  const edited = decor.moveItems(office, ['airlock'], 0, -1, false)
  const rebuilt = generateOfficeLayout(edited, defaultLayoutRecipe())
  assert.deepEqual(gowns(rebuilt), [['airlock', edited.world.items.airlock]])
  assert.equal(gates(rebuilt, 'airlock').length, 2)
  assertOffice(rebuilt)
})

test('a continuous contact shared by two office buildings gets one shower', () => {
  const office = createDefaultOffice()
  const { rooms } = office.world
  office.world = {
    rooms: {
      west: { ...rooms.office, bounds: [-12, 0, 2, 10] },
      east: { ...rooms.office, bounds: [2, 0, 16, 10] },
      fab: { ...rooms.cleanroom, bounds: [0, 10, 4, 22] },
    },
    bays: {}, walls: {}, items: {},
  }
  const expanded = decor.resizeSpace(office, 'fab', [0, 10, 4, 24])
  const [[id, shower]] = gowns(expanded)
  assert.equal(gowns(expanded).length, 1)
  assert.equal(shower.pose[2], 10)
  assert.equal(gates(expanded, id).length, 2)
  assert.doesNotThrow(() => decor.requireFabContact(expanded))
  const detached = decor.resizeSpace(expanded, 'fab', [0, 11, 4, 24])
  assert.equal(Object.keys(detached.world.items).length, 0)
  assert.throws(() => decor.requireFabContact(detached), /사무실과 맞닿는 면이 없습니다/)
})

test('resizing an office to meet a new FAB installs a second access pair', () => {
  const office = createDefaultOffice()
  office.world.rooms.northFab = { ...office.world.rooms.cleanroom, bounds: [-19, -52.25, -15, -38.25] }
  const resized = decor.resizeSpace(office, 'office', [-34, -38.25, 0, 3])
  assert.equal(gowns(resized).length, 2)
  const gate = Object.values(resized.world.items).find(i => i.gateSide === 'exit' && i.room === 'northFab')
  assert.equal(gates(resized, gate.gateFor).length, 2)
  assertOffice(resized)
})
