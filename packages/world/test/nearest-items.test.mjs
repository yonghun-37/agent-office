import assert from 'node:assert/strict'
import test from 'node:test'
import { assertOffice, createDefaultOffice } from '../dist/index.js'
import { gridOffsets } from '../dist/nearest-placement.js'
import { duplicateItems, nudgeItemInSpace, resolveMoveItems, resolvePlaceItems, resolveRotateItems } from '../dist/decor.js'
import { catalogLayout } from './fixtures/catalog-office.mjs'

const item = (pose, footprint = [-0.5, -0.5, 0.5, 0.5]) => ({
  type: 'cabinet', label: '수납장', room: 'office', tags: [], capabilities: [],
  pose, footprint, oht: false, workSpots: [],
})

function emptyFloor(bounds) {
  const office = catalogLayout()
  const floor = { ...office.world.rooms.office, bounds }
  office.world = { rooms: { office: floor }, walls: {}, items: {}, bays: {} }
  office.activities = { other: { label: '휴식', verb: '휴식', zone: 'office', places: [] } }
  office.rules = []
  office.parts = []
  office.lines = []
  office.routing = { rules: [], defaultPartId: '' }
  return office
}

test('nearest offsets cover every snap cell once, in Euclidean distance order, within the radius', () => {
  const offsets = gridOffsets(1)
  assert.deepEqual(offsets[0], [0, 0])
  assert.equal(offsets.length, 49)
  assert.equal(new Set(offsets.map(String)).size, 49)
  const distances = offsets.map(([x, z]) => {
    assert.ok(Number.isInteger(x * 4) && Number.isInteger(z * 4))
    return x * x + z * z
  })
  assert.deepEqual(distances, [...distances].sort((a, b) => a - b))
  assert.ok(distances.at(-1) <= 1)
})

test('an obstructed move lands at the closest snap point and preserves its requested yaw on ties', () => {
  const office = emptyFloor([-4, -4, 4, 4])
  office.world.items.crate = item([2, 0, 0, 0])
  office.world.items.obstacle = item([0, 0, 0, 0])
  const moved = resolveMoveItems(office, ['crate'], -2, 0, false)
  const [x,, z, yaw] = moved.world.items.crate.pose
  assert.equal(Math.hypot(x, z), 1)
  assert.equal(yaw, 0)
  assert.deepEqual(office.world.items.crate.pose, [2, 0, 0, 0])
  assertOffice(moved)
})

test('catalog placement tries the four rotations before increasing its distance', () => {
  const office = emptyFloor([-1, -4, 1, 4])
  const wide = item([0, 0, 0, 0], [-1.5, -.4, 1.5, .4])
  const placed = resolvePlaceItems(office, wide, 0, 0, false)
  assert.deepEqual(placed.office.world.items[placed.ids[0]].pose, [0, 0, 0, 90])
  const moved = resolveMoveItems(placed.office, placed.ids, 0, .25, false)
  assert.deepEqual(moved.world.items[placed.ids[0]].pose, [0, 0, .25, 90])
  assertOffice(moved)
})

test('a new air shower snaps from the office center and stays at an exact valid wall drop', () => {
  const office = createDefaultOffice(['agent/office-analyst', 'agent/office-researcher'])
  const [left, north, right, south] = office.world.rooms.office.bounds
  const template = office.world.items.airlock
  const snapped = resolvePlaceItems(office, template, (left + right) / 2, (north + south) / 2, false)
  assert.deepEqual(snapped.office.world.items[snapped.ids[0]].pose, [right, 0, -3.47, 0])
  assert.deepEqual(Object.values(snapped.office.world.items).filter(item => item.gateFor === snapped.ids[0])
    .map(item => item.gateSide).sort(), ['entry', 'exit'])

  const exact = resolvePlaceItems(office, template, right, -3.25, false)
  assert.deepEqual(exact.office.world.items[exact.ids[0]].pose, [right, 0, -3.25, 0])
  assertOffice(exact.office)
})

test('nudging stays inside the specified space, retaining room and bay membership', () => {
  const office = emptyFloor([0, 0, 8, 8])
  office.world.bays.spot = { room: 'office', label: '장비', bounds: [0, 0, 3, 3] }
  office.world.items.tool = { ...item([3.5, 0, 1.5, 0]), bay: 'spot' }
  const moved = nudgeItemInSpace(office, 'tool', office.world.bays.spot.bounds)
  assert.deepEqual(moved.world.items.tool.pose, [2.5, 0, 1.5, 0])
  assert.equal(moved.world.items.tool.bay, 'spot')
  assert.equal(moved.world.items.tool.room, 'office')
})

test('unobstructed footprint still needs reachable work spots, and rotation can slide away from a wall', () => {
  const office = emptyFloor([0, 0, 6, 6])
  const cabinet = item([2, 0, 2, 0])
  cabinet.workSpots = [{ id: 'operator', use: 'work', yawDeg: 0, offset: [0, 0, -1.5] }]
  office.world.items.cabinet = cabinet
  const moved = resolveMoveItems(office, ['cabinet'], 0, -1.5, false)
  assert.equal(moved.world.items.cabinet.pose[2], .5)
  assert.notEqual(moved.world.items.cabinet.pose[3], 0)
  assertOffice(moved)

  office.world.items.cabinet = item([2, 0, .5, 0], [-2, -.25, 2, .25])
  const rotated = resolveRotateItems(office, ['cabinet'], 90)
  assert.deepEqual(rotated.world.items.cabinet.pose, [2, 0, 2, 90])
  assertOffice(rotated)
})

test('a cabinet near a doorway resolves to a pose that keeps workplaces on both sides connected', () => {
  const office = emptyFloor([0, 0, 10, 10])
  office.world.walls.divider = { room: 'office', kind: 'partition', from: [5, 0], to: [5, 10],
    openings: [{ at: 5, width: 1.25, toRoom: 'office' }] }
  for (const [id, x] of [['left', 2], ['right', 8]]) {
    office.world.items[id] = { ...item([x, 0, 5, 0]), workSpots: [{ id: 'work', use: 'work', yawDeg: 0, offset: [0, 0, 1] }] }
  }
  const cabinet = item([4.25, 0, 5, 0], [-.5, -.85, .5, .85])
  office.world.items.cabinet = cabinet
  assert.throws(() => assertOffice(office), /unreachable/)
  office.world.items.cabinet = { ...cabinet, pose: [4, 0, 2, 0] }
  assertOffice(office)
  const resolved = resolveMoveItems(office, ['cabinet'], .25, 3, false)
  assertOffice(resolved)
  assert.notDeepEqual(resolved.world.items.cabinet.pose, cabinet.pose)
})

test('a full or distant floor leaves the source document intact', () => {
  const office = emptyFloor([-1, -1, 1, 1])
  office.world.items.block = item([0, 0, 0, 0], [-1, -1, 1, 1])
  const before = structuredClone(office)
  assert.throws(() => resolvePlaceItems(office, item([0, 0, 0, 0]), 0, 0, false), /가까운/)
  assert.throws(() => resolvePlaceItems(office, item([0, 0, 0, 0]), 1000, 0, false), /가까운/)
  assert.deepEqual(office, before)
})

test('duplication fits a half-metre opening and preserves the source orientation', () => {
  const office = emptyFloor([0, 0, 1, .5])
  office.world.items.cabinet = item([.25, 0, .25, 0], [-.25, -.25, .25, .25])
  const copy = duplicateItems(office, ['cabinet'])
  assert.deepEqual(copy.office.world.items[copy.ids[0]].pose, [.75, 0, .25, 0])
  assertOffice(copy.office)
})

test('a move whose closest valid pose is its starting position leaves history and ownership intact', () => {
  const office = emptyFloor([0, 0, 1, 1])
  office.world.items.cabinet = item([.5, 0, .5, 0])
  assert.ok(resolveMoveItems(office, ['cabinet'], 1, 0, false) === office)
})
