import assert from 'node:assert/strict'
import test from 'node:test'
import * as world from '../dist/index.js'
import * as decor from '../dist/decor.js'

const windows = office => Object.entries(office.world.walls).filter(([, wall]) => wall.auto)
const floor = (kind, bounds) => ({ kind, bounds, label: kind, finish: 'tile' })

test('default and wizard windows use the north and west facades while the fab and entrance sides stay clear', () => {
  const office = world.createDefaultOffice()
  const { bounds: [left, north, right, south] } = office.world.rooms.office
  const panes = windows(office).map(([, w]) => w)
  assert.ok(panes.some(w => w.from[0] === left && w.to[0] === left))
  assert.ok(panes.some(w => w.from[1] === north && w.to[1] === north))
  assert.ok(panes.every(w => w.from[0] !== right || w.to[0] !== right))
  assert.ok(panes.every(w => w.from[1] !== south || w.to[1] !== south))
  assert.deepEqual(world.generateOfficeLayout(office, world.defaultLayoutRecipe()).world.walls, office.world.walls)
})

test('windows avoid shared floors, corners, authored openings, partition furniture and the lobby', () => {
  const office = world.createDefaultOffice()
  office.world = {
    rooms: { office: floor('office', [0,0,24,24]), fab: floor('cleanroom', [24,10,40,24]), wing: floor('office',[8,-8,24,0]) },
    bays: {}, items: {partition: { ...world.catalogOffice.world.items['work-glazed-screen'], room: 'office', pose: [0,0,8,90] }},
    walls: { westDoor: { kind:'glass', room:'office', from:[0,15], to:[0,20], openings:[{ at:2.5, width:3, toRoom:'office' }] } },
  }
  const { entrance } = world.siteAccess(office)
  const edit = world.repairOfficeWindows(office)
  assert.ok(edit.added.length > 5)
  const partition = office.world.items.partition
  for (const [, w] of windows(edit.office)) {
    assert.notEqual(w.room, 'fab')
    if (w.from[0] === w.to[0] && w.from[0] === 24) assert.ok(w.to[1] < 10)
    if (w.from[1] === w.to[1] && w.from[1] === 0) assert.ok(w.to[0] < 8)
    if (w.from[0] === w.to[0] && w.from[0] === 0) {
      assert.ok(w.to[1] < 15 || w.from[1] > 20)
      assert.ok(w.to[1] < partition.pose[2] - 1 || w.from[1] > partition.pose[2] + 1)
    }
    if (w.from[1] === entrance.z && w.to[1] === entrance.z)
      assert.ok(w.to[0] < entrance.x - 1.6 || w.from[0] > entrance.x + 1.6)
  }
  assert.deepEqual(world.siteAccess(edit.office).entrance, entrance)
  assert.equal(world.repairOfficeWindows(edit.office).office, edit.office)
})

test('moving or deleting a generated pane preserves ownership across repair, resize and wizard', () => {
  const office = world.createDefaultOffice()
  const [first, second] = windows(office)
  assert.ok(first && second)
  const moved = decor.moveWindow(office, first[0], 0.25, 0)
  assert.ok(!moved.world.walls[first[0]].auto)
  assert.deepEqual(moved.world.walls[first[0]].from, [first[1].from[0] + 0.25, first[1].from[1]])
  const edited = decor.removeWindow(moved, second[0])
  assert.deepEqual(edited.world.omittedWindowSlots.toSorted(), [first[0], second[0]].sort())
  const [l,n,r,s] = office.world.rooms.office.bounds
  const resized = decor.resizeRoom(edited, 'office', [l,n,r,s+6])
  for (const saved of [world.repairOfficeWindows(edited).office, resized, world.generateOfficeLayout(edited,world.defaultLayoutRecipe())]) {
    assert.deepEqual(saved.world.walls[first[0]], edited.world.walls[first[0]])
    assert.equal(saved.world.walls[second[0]], undefined)
    assert.deepEqual(saved.world.omittedWindowSlots, edited.world.omittedWindowSlots)
  }
})

test('raw geometry saves distinguish a direct window edit from automatic wall movement', () => {
  const before = world.createDefaultOffice()
  const [first, second] = windows(before)
  assert.ok(first && second)
  const raw = structuredClone(before)
  raw.world.walls[first[0]].from[0] += 0.25
  raw.world.walls[first[0]].to[0] += 0.25
  delete raw.world.walls[second[0]]
  const saved = world.repairOfficeWindows(raw, before).office
  assert.equal(saved.world.walls[first[0]].auto, undefined)
  assert.equal(saved.world.walls[second[0]], undefined)
  const resized = structuredClone(before)
  resized.world.rooms.office.bounds[1] -= 6
  const changed = world.repairOfficeWindows(resized, before)
  assert.ok(windows(changed.office).some(([,w]) => w.from[1] === resized.world.rooms.office.bounds[1] && w.to[1] === w.from[1]))
  assert.equal(changed.office.world.omittedWindowSlots, undefined)
})

test('adding and removing an adjoining office grows and restores only exposed facade sections', () => {
  const base = world.createDefaultOffice()
  const {office: expanded, id} = decor.addSpace(base,'office','office')
  assert.ok(windows(expanded).some(([,wall]) => wall.room === id))
  const [left, shared, right] = expanded.world.rooms[id].bounds
  assert.ok(windows(expanded).every(([,wall]) => wall.from[1] !== shared || wall.to[1] !== shared ||
    wall.to[0] <= left || wall.from[0] >= right))
  assert.equal(world.repairOfficeWindows(expanded).office, expanded)
  const restored = decor.removeSpace(expanded,id)
  assert.deepEqual(restored.world.walls,base.world.walls)
})

test('coincident overlapping exterior edges cover each length only once', () => {
  const base = world.createDefaultOffice()
  base.world = {items:{}, walls:{}, bays:{}, rooms:{
    office:floor('office',[0,0,25,12]), wing:floor('office',[9,0,35,12]),
  }}
  const panes = windows(world.repairOfficeWindows(base).office)
    .map(([,w]) => w).filter(w => w.from[1] === 0 && w.to[1] === 0)
    .sort((a,b) => a.from[0]-b.from[0])
  assert.ok(panes.some(w => w.from[0] >= 25))
  for (let i = 1; i < panes.length; i++) assert.ok(panes[i-1].to[0] <= panes[i].from[0])
})

test('prior omissions persist when an older editor saves a document without window metadata', () => {
  const office = world.createDefaultOffice()
  const [first] = windows(office)
  const deleted = decor.removeWindow(office,first[0])
  const raw = structuredClone(deleted)
  delete raw.world.omittedWindowSlots
  const repaired = world.repairOfficeWindows(raw,deleted).office
  assert.equal(repaired.world.walls[first[0]], undefined)
  assert.deepEqual(repaired.world.omittedWindowSlots,deleted.world.omittedWindowSlots)
})

test('an authored exterior sill supports glazing while its doorway and interior partition remain clear', () => {
  const base = world.createDefaultOffice()
  const sill = {kind:'low', room:'office', from:[24,0.25], to:[0,0.25], openings:[{at:14,width:2,toRoom:'office'}]}
  base.world = {items:{}, bays:{}, rooms:{office:floor('office',[0,0,24,14])}, walls:{
    sill, partition:{kind:'low',room:'office',from:[20,0.2],to:[20,6],openings:[]},
  }}
  const result = world.repairOfficeWindows(base).office
  const north = windows(result).map(([,w]) => w).filter(w => w.from[1] === 0 && w.to[1] === 0)
  assert.ok(north.some(w => w.to[0] < 9))
  assert.ok(north.some(w => w.from[0] > 11))
  assert.ok(north.every(w => (w.to[0] < 9 || w.from[0] > 11) && (w.to[0] < 20 || w.from[0] > 20)))
  assert.deepEqual(result.world.walls.sill,sill)
})

test('legacy subrooms projecting outside their parent expose only their outward-facing walls', () => {
  const base = world.createDefaultOffice()
  base.world = {items:{}, walls:{}, bays:{}, rooms:{
    office:floor('office',[0,0,25,12]), lounge:{...floor('lounge',[10,-8,21,1]),parent:'office'},
    fab:floor('cleanroom',[25,0,45,12]), analysis:{...floor('analysis',[30,-8,40,3]),parent:'fab'},
  }}
  const panes = windows(world.repairOfficeWindows(base).office).map(([,w]) => w)
  assert.ok(panes.some(w => w.from[1] === -8 && w.to[1] === -8 && w.room === 'lounge'))
  assert.ok(panes.every(w => w.room !== 'analysis' && w.room !== 'fab'))
  assert.ok(panes.every(w => w.from[1] !== 0 || w.to[1] !== 0 || w.to[0] < 10 || w.from[0] > 21))
})

test('extending a facade preserves the omitted physical slot along the original wall', () => {
  const base = world.createDefaultOffice()
  base.world = {items:{}, walls:{}, bays:{}, rooms:{office: floor('office',[0,0,30,16])}}
  const layout = world.repairOfficeWindows(base).office
  const original = windows(layout).filter(([,wall]) => wall.from[1] === 0 && wall.to[1] === 0)[2]
  const removed = decor.removeWindow(layout,original[0])
  const expanded = decor.resizeRoom(removed,'office',[-4.5,0,30,16])
  assert.ok(windows(expanded).every(([,wall]) => wall.from[1] !== 0 || wall.to[1] !== 0 ||
    wall.to[0] <= original[1].from[0] || wall.from[0] >= original[1].to[0]))
})

test('short exterior faces receive a pane between their corner clearances', () => {
  const base = world.createDefaultOffice()
  base.world = {items:{},walls:{},bays:{},rooms:{office:floor('office',[1,1,6,6])}}
  const panes = windows(world.repairOfficeWindows(base).office).map(([,w]) => w)
  for (const [axis,edge] of [[0,1],[0,6],[1,1]]) {
    assert.ok(panes.some(w => w.from[axis] === edge && w.to[axis] === edge))
  }
  assert.ok(panes.every(w => w.from[1] !== 6 || w.to[1] !== 6))
})

test('an unrepresentably long persisted office facade fails before allocating its panes', () => {
  const base = world.createDefaultOffice()
  base.world = {items:{},bays:{},rooms:{
    office:floor('office',[0,0,1e25,10]), meeting:{...floor('meeting',[2,2,8,8]),parent:'office'},
  },walls:{south:{kind:'solid',room:'office',from:[0,10],to:[1e25,10],openings:[]}}}
  assert.throws(() => world.repairOfficeWindows(base), /바닥 범위/)
})

test('moving the site gate to a different facade excludes that entire side', () => {
  const base = world.createDefaultOffice()
  base.world = {items:{}, bays:{}, rooms:{office:floor('office',[0,0,28,18])}, walls:{
    south:{room:'office', kind:'solid', from:[0,18], to:[28,18], openings:[]},
  }}
  const { entrance } = world.siteAccess(base)
  assert.equal(entrance.z, 0)
  const layout = world.repairOfficeWindows(base).office
  assert.ok(windows(layout).length > 0)
  assert.ok(windows(layout).every(([,w]) => w.from[1] !== 0 || w.to[1] !== 0))
})

test('obstacles and perpendicular junctions split the curtain wall at narrow opaque posts', () => {
  const base = world.createDefaultOffice()
  base.world = {items:{}, bays:{}, rooms:{office:floor('office',[0,0,36,20])}, walls:{
    pillar:{room:'office', kind:'solid', from:[9,0], to:[12,0], openings:[], thickness:0.2},
    join:{room:'office', kind:'glass', from:[23,1], to:[23,16], openings:[], thickness:0.2},
  }}
  const panes = windows(world.repairOfficeWindows(base).office).map(([,w]) => w)
    .filter(w => w.from[1] === 0 && w.to[1] === 0)
  for (const [a,b] of [[0,8.9],[12.1,22.9],[23.1,36]]) {
    const group = panes.filter(w => w.from[0] >= a && w.to[0] <= b)
    assert.ok(group.length, 'every sufficiently long clear segment has a pane')
    const left = group[0].from[0] - a
    const right = b - group.at(-1).to[0]
    assert.ok(left > 0 && left < .25 && right > 0 && right < .25)
    assert.ok(Math.abs(left - right) < 0.01, 'equal clear margins at both ends')
  }
  assert.ok(panes.every(w => w.to[0] < 9 || w.from[0] > 12))
  assert.ok(panes.every(w => w.to[0] < 23 || w.from[0] > 23))
})

test('legacy grid tombstones protect the original physical openings through recentering and resize', () => {
  const base = world.createDefaultOffice()
  const id = 'window-office-north-2'
  const movedId = 'window-office-north-4'
  const moved = {room:'office', kind:'window', from:[19,3], to:[21.8,3], openings:[]}
  base.world = {rooms:{office:floor('office',[0,0,38,16])}, items:{}, bays:{},
    omittedWindowSlots:[id,movedId], walls:{[movedId]:moved}}
  const migrated = world.repairOfficeWindows(base).office
  const resized = decor.resizeRoom(migrated,'office',[-1.75,0,40,16])
  for (const layout of [migrated,resized]) {
    assert.deepEqual(layout.world.walls[movedId], moved)
    assert.deepEqual(layout.world.omittedWindowSlots,[id,movedId])
    for (const [,w] of windows(layout).filter(([,w]) => w.from[1] === 0 && w.to[1] === 0)) {
      for (const [a,b] of [[9.6,12.4],[18.6,21.4]])
        assert.ok(w.to[0] <= a || w.from[0] >= b, 'another slot must not refill an R21 omission')
    }
    assert.equal(world.repairOfficeWindows(layout).office,layout)
  }
})

test('a raw R21 pane deletion arriving during migration reserves its original slot', () => {
  const before = world.createDefaultOffice()
  const id = 'window-office-north-2'
  before.world = {rooms:{office:floor('office',[0,0,38,16])}, items:{}, bays:{}, walls:{
    [id]:{room:'office', kind:'window', from:[9.6,0], to:[12.4,0], openings:[], auto:true},
  }}
  const raw = structuredClone(before)
  delete raw.world.walls[id]
  const saved = world.repairOfficeWindows(raw,before).office
  assert.deepEqual(saved.world.omittedWindowSlots,[id])
  assert.ok(windows(saved).every(([,w]) => w.from[1] !== 0 || w.to[1] !== 0 ||
    w.to[0] <= 9.6 || w.from[0] >= 12.4))
})

test('curtain wall fills each unobstructed run with contiguous roughly 1.5 m panels', () => {
  const base = world.createDefaultOffice()
  base.world = {items:{}, walls:{}, bays:{}, rooms:{office: floor('office',[0,0,30,16])}}
  const layout = world.repairOfficeWindows(base).office
  const north = windows(layout).map(([,w]) => w).filter(w => w.from[1] === 0 && w.to[1] === 0)
  assert.ok(north[0].from[0] > 0 && north[0].from[0] < .25)
  assert.ok(north.at(-1).to[0] > 29.75)
  for (const [i,wall] of north.entries()) {
    assert.ok(Math.abs(wall.to[0] - wall.from[0] - 1.5) < .1)
    if (i) assert.equal(north[i-1].to[0],wall.from[0])
  }
})

test('a panel moved into the office can slide past its neighbour while its original slot stays solid', () => {
  const base = world.createDefaultOffice()
  base.world = {items:{}, walls:{}, bays:{}, rooms:{office: floor('office',[0,0,30,16])}}
  const layout = world.repairOfficeWindows(base).office
  const [id, original] = windows(layout)[4]
  const [nextId, next] = windows(layout)[5]
  const raised = decor.moveWindow(layout, id, 0, .25)
  const moved = decor.moveWindow(raised, id, .5, 0)
  assert.deepEqual(moved.world.walls[nextId], next)
  assert.deepEqual(moved.world.omittedWindowSlots, [id])
  assert.deepEqual(moved.world.walls[id].from, [original.from[0] + .5, .25])
})

test('window drag snaps clear of a crossing pane and preserves its requested length', () => {
  const base = world.createDefaultOffice()
  base.world = { rooms: { office: floor('office', [0, 0, 20, 20]) }, items: {}, bays: {}, walls: {
    pane: { room: 'office', kind: 'window', from: [2, 4], to: [4, 4], openings: [] },
    fixed: { room: 'office', kind: 'window', from: [7, 4], to: [9, 4], openings: [] },
  } }
  base.parts = []
  base.lines = []
  base.routing = { defaultPartId: '', rules: [] }
  base.activities = { other: { label: '작업', verb: '작업', zone: 'office', places: [] } }
  base.rules = []
  world.assertOffice(base)
  const edited = decor.resolveWindowMove(base, 'pane', 5, 0)
  world.assertOffice(edited)
  const pane = edited.world.walls.pane
  assert.equal(pane.from[0], 7)
  assert.equal(Math.abs(pane.from[1] - 4), 0.25)
  assert.deepEqual(pane.to, [9, pane.from[1]])
  assert.deepEqual(edited.world.walls.fixed, base.world.walls.fixed)
  assert.deepEqual(base.world.walls.pane.from, [2, 4])
})
