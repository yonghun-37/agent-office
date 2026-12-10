import assert from 'node:assert/strict'
import test from 'node:test'
import * as world from '../dist/index.js'
import * as decor from '../dist/decor.js'

const windows = office => Object.entries(office.world.walls).filter(([, wall]) => wall.auto)
const floor = (kind, bounds) => ({ kind, bounds, label: kind, finish: 'tile' })

test('default and wizard windows cover all exterior orientations beside meeting rooms and lounges', () => {
  const office = world.createDefaultOffice()
  const { bounds: [left, north, right, south] } = office.world.rooms.office
  const panes = windows(office).map(([, w]) => w)
  assert.ok(panes.length > 8)
  for (const [axis, edge] of [[0,left],[0,right],[1,north],[1,south]]) {
    assert.ok(panes.some(w => w.from[axis] === edge && w.to[axis] === edge))
  }
  for (const room of Object.values(office.world.rooms).filter(r => ['meeting','lounge'].includes(r.kind))) {
    const side = room.bounds[2] === right - 1 ? right : left
    assert.ok(panes.some(w => w.from[0] === side && w.to[0] === side &&
      w.from[1] >= room.bounds[1] && w.to[1] <= room.bounds[3]), room.label)
  }
  assert.deepEqual(world.generateOfficeLayout(office, world.defaultLayoutRecipe()).world.walls, office.world.walls)
})

test('windows avoid shared floors, corners, authored openings, partition furniture and the lobby', () => {
  const office = world.createDefaultOffice()
  office.world = {
    rooms: { office: floor('office', [0,0,24,24]), fab: floor('cleanroom', [24,10,40,24]), wing: floor('office',[8,-8,24,0]) },
    bays: {}, items: {partition: { ...office.world.items['part-partition-0'], room: 'office', pose: [0,0,8,90] }},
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
  assert.ok(changed.updated.length)
  assert.equal(changed.office.world.omittedWindowSlots, undefined)
})

test('adding and removing an adjoining office grows and restores only exposed facade sections', () => {
  const base = world.createDefaultOffice()
  const {office: expanded, id} = decor.addSpace(base,'office','office')
  assert.ok(windows(expanded).some(([,wall]) => wall.room === id))
  assert.ok(windows(base).some(([key]) => !expanded.world.walls[key]))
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
  for (let i = 1; i < panes.length; i++) assert.ok(panes[i-1].to[0] < panes[i].from[0])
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

test('extending a facade by one pitch preserves the omitted physical slot along the original wall', () => {
  const base = world.createDefaultOffice()
  base.world = {items:{}, walls:{}, bays:{}, rooms:{office: floor('office',[0,0,30,16])}}
  const layout = world.repairOfficeWindows(base).office
  const original = windows(layout).filter(([,wall]) => wall.from[1] === 0 && wall.to[1] === 0)[2]
  const removed = decor.removeWindow(layout,original[0])
  const expanded = decor.resizeRoom(removed,'office',[-4.5,0,30,16])
  assert.ok(windows(expanded).every(([,wall]) => wall.from[1] !== 0 || wall.to[1] !== 0 ||
    wall.to[0] < original[1].from[0] || wall.from[0] > original[1].to[0]))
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
  base.world = {items:{},walls:{},bays:{},rooms:{office:floor('office',[0,0,1e25,10])}}
  assert.throws(() => world.repairOfficeWindows(base), /바닥 범위/)
})
