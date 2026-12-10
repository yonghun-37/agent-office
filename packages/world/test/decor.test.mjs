import test from 'node:test'
import assert from 'node:assert/strict'
import { createDefaultOffice, assertOffice, deriveNavigation, deriveOht, tourPool } from '../dist/index.js'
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
  const office = createDefaultOffice()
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
  const office = createDefaultOffice()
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
  const office = createDefaultOffice()
  office.world.rooms.meeting.scaleTable = true
  const bounds = [...office.world.rooms.meeting.bounds]
  bounds[2] += 0.5
  const next = resizeRoom(office, 'meeting', bounds)
  assertOffice(next)
  assert.equal(next.world.walls['meeting-east-north'].from[0], bounds[2])
  assert.ok(next.world.items['meeting-table'].scale[0] > office.world.items['meeting-table'].scale[0])
  assert.throws(() => resizeRoom(office, 'cleanroom', [0, -10, 10, 10]), /밖/)
  assert.throws(() => resizeRoom(office, 'meeting', [-40, -12, -22, -3]), /밖/)
})
