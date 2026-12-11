import assert from 'node:assert/strict'
import test from 'node:test'
import { catalogOffice, createDefaultOffice, defaultLayoutRecipe, generateOfficeLayout, assignPartDesks, deriveNavigation, migrateOffice } from '../dist/index.js'
import * as decor from '../dist/decor.js'
const { addSpace, moveItems, resizeSpace, LayoutHistory } = decor
import { transform, itemBounds } from '../dist/geometry.js'

const members = Array.from({ length: 12 }, (_, i) => 'agent/p' + i)
function smallOffice(count) {
  const recipe = defaultLayoutRecipe()
  recipe.parts = [{ ...recipe.parts[0], memberIds: members.slice(0, count), leadAgent: members[0], lineIds: [] }]
  Object.assign(recipe, { analysis: false, lines: [], meetingRooms: 0, lounges: 0 })
  return generateOfficeLayout(createDefaultOffice(), recipe)
}
function furniture(office, part = office.parts[0]) {
  return Object.entries(office.world.items).filter(([, i]) => i.room === part.areaId)
}
test('pod seats face the team from the head and face each other across each row; aisles remain walkable', () => {
  const office = smallOffice(6)
  const part = office.parts[0], entries = furniture(office), nav = deriveNavigation(office)
  const desks = part.memberIds.map(owner => entries.find(([, i]) => i.deskOwner === owner))
  const [l, n, r, s] = office.world.rooms[part.areaId].bounds, center = (l + r) / 2
  assert.equal(desks[0][1].pose[0], center)
  const seats = desks.map(([id, desk]) => {
    const spot = desk.workSpots[0], position = transform(spot.offset, desk.pose)
    assert.deepEqual(nav.nodes[id + '/' + spot.id], position)
    assert.equal(nav.route('entrance/inside', id + '/' + spot.id).at(-1), id + '/' + spot.id)
    return position
  })
  assert.ok(seats[0][2] < desks[0][1].pose[2])
  assert.equal((desks[0][1].pose[3] + desks[0][1].workSpots[0].yawDeg) % 360, 0)
  const screens = entries.filter(([, i]) => i.tags.includes('partition')).map(([, i]) => i)
  for (const [i, [id, item]] of entries.entries()) {
    const [l, n, r, s] = itemBounds(item)
    for (const [otherId, other] of entries.slice(i + 1)) {
      const [ol, on, or, os] = itemBounds(other)
      assert.ok(r <= ol || or <= l || s <= on || os <= n, id + ' overlaps ' + otherId)
    }
  }
  assert.equal(screens.length, 6) // one front screen, three central screens and two row separators
  const rowZ = []
  for (const [i, [, desk]] of desks.slice(1).entries()) {
    const side = i % 2 ? 1 : -1
    assert.equal((desk.pose[3] + desk.workSpots[0].yawDeg + 360) % 360, side === -1 ? 90 : 270)
    assert.ok((desk.pose[0] - center) * side > 0)
    assert.ok((seats[i + 1][0] - desk.pose[0]) * side > 0)
    assert.ok(side < 0 ? seats[i + 1][0] - l > 1.2 : r - seats[i + 1][0] > 1.2)
    if (side < 0) rowZ.push(desk.pose[2])
    else assert.equal(desk.pose[2], rowZ.at(-1))
    assert.ok(screens.some(i => i.pose[0] === center && i.pose[2] === desk.pose[2]))
  }
  assert.ok(Math.abs((rowZ[1] - rowZ[0]) - (rowZ[2] - rowZ[1])) < 1e-8)
  for (const z of rowZ) {
    const transverse = screens.filter(i => i.pose[3] === 0 && i.pose[2] < z).at(-1)
    assert.ok(z - 1.25 > itemBounds(transverse)[3])
  }
  assert.ok(s - rowZ.at(-1) - 1.25 >= 1.2 && seats[0][2] - n >= 1.2)
})

test('pod changes grow and compact rows, replace the leader and leave an empty room', () => {
  let office = smallOffice(1)
  const areaId = office.parts[0].areaId
  const firstBounds = [...office.world.rooms[areaId].bounds]
  office.parts[0].memberIds = members.slice(0, 8)
  office.parts[0].leadAgent = members[3]
  office = assignPartDesks(office)
  const seats = furniture(office).filter(([, i]) => i.deskOwner).map(([, i]) => i)
  assert.equal(seats.length, 8)
  assert.equal(seats.sort((a,b) => a.pose[2] - b.pose[2])[0].deskOwner, members[3])
  assert.ok(office.world.rooms[areaId].bounds[3] - office.world.rooms[areaId].bounds[1] > firstBounds[3] - firstBounds[1])
  office.parts[0].memberIds = [members[3], members[7]]
  office = assignPartDesks(office)
  assert.equal(furniture(office).length, 4)
  office.parts[0].memberIds = []
  delete office.parts[0].leadAgent
  assert.deepEqual(furniture(assignPartDesks(office)), [])
})

test('decorating a pod freezes its furniture across staffing edits and undo restores automatic geometry', () => {
  const office = smallOffice(5), first = furniture(office).find(([, i]) => i.deskOwner === members[1])
  const history = new LayoutHistory(office)
  history.apply(moveItems(office, [first[0]], -1, 0, true))
  const custom = history.current
  assert.equal(custom.world.rooms[custom.parts[0].areaId].podSeats, 'custom')
  const restored = decor.restoreAutomaticPod(custom, office.parts[0].areaId)
  assert.equal(restored.world.rooms[office.parts[0].areaId].podSeats, 5)
  assert.deepEqual(Object.fromEntries(furniture(restored)), Object.fromEntries(furniture(office)))
  const poses = furniture(custom).map(([id, i]) => [id, i.pose])
  custom.parts[0].memberIds.push(members[5])
  const grown = assignPartDesks(custom, 'reconcile')
  for (const [id, pose] of poses) assert.deepEqual(grown.world.items[id].pose, pose)
  const appended = furniture(grown).find(([, i]) => i.deskOwner === members[5])[1]
  assert.equal(Math.abs(appended.pose[3]), 90)
  history.undo()
  assert.equal(history.current.world.rooms[office.parts[0].areaId].podSeats, 5)
  const added = addSpace(office, 'work', '')
  assert.equal(added.office.world.rooms[added.id].podSeats, 0)
  assert.deepEqual(furniture(added.office, added.office.parts.at(-1)), [])
})

test('resizing an automatic pod centres its desks and partitions and keeps owners in their slots', () => {
  const office = smallOffice(5), { areaId } = office.parts[0]
  const [l, n, r, s] = office.world.rooms[areaId].bounds
  const desks = furniture(office).filter(([, item]) => item.deskOwner)
  // Swapped owner assignments catch a relayout that seats the roster from scratch.
  const secondDesk = desks[1][1], thirdDesk = desks[2][1]
  const secondOwner = secondDesk.deskOwner
  secondDesk.deskOwner = thirdDesk.deskOwner
  thirdDesk.deskOwner = secondOwner
  const before = structuredClone(office)
  const resized = resizeSpace(office, areaId, [l - 2, n - 2, r, s])
  assert.deepEqual(office, before)
  assert.equal(resized.world.rooms[areaId].podSeats, 5)
  assert.equal(furniture(resized).length, furniture(office).length)
  for (const [id, item] of furniture(office)) {
    const after = resized.world.items[id]
    assert.equal(after.deskOwner, item.deskOwner)
    assert.ok(Math.abs(after.pose[0] - item.pose[0] + 1) < 1e-8, id)
    assert.ok(Math.abs(after.pose[2] - item.pose[2] + 1) < 1e-8, id)
    assert.equal(after.pose[3], item.pose[3])
  }
  const reconciled = assignPartDesks(resized, 'reconcile')
  assert.equal(reconciled.world.rooms[areaId].podSeats, 5)
  assert.deepEqual(furniture(reconciled).filter(([, item]) => item.deskOwner).map(([id, item]) => [id, item.deskOwner]),
    desks.map(([id, item]) => [id, item.deskOwner]))
})

test('shrinking a pod clamps both edges to the space for the current rows', () => {
  const office = smallOffice(5), { areaId } = office.parts[0]
  const [l, n, r, s] = office.world.rooms[areaId].bounds
  const resized = resizeSpace(office, areaId, [l + 4, n, r, s - 4])
  assert.deepEqual(resized.world.rooms[areaId].bounds, [r - 9, n, r, n + 11.45])
  assert.equal(resized.world.rooms[areaId].podSeats, 5)
  assert.deepEqual(Object.fromEntries(furniture(resized)), Object.fromEntries(furniture(office)))
})

test('ordinary furniture edits keep automatic seating through reconciliation', () => {
  const office = smallOffice(5), { areaId } = office.parts[0]
  const [l, n] = office.world.rooms[areaId].bounds
  const plant = Object.values(catalogOffice.world.items).find(item => item.type === 'plant')
  const { office: edited, ids: [id] } = decor.placeItems(office, { ...plant, room: areaId }, l + 1, n + 1, true)
  assert.equal(edited.world.items[id].room, areaId)
  assert.equal(edited.world.rooms[areaId].podSeats, 5)
  const reconciled = assignPartDesks(edited, 'reconcile')
  assert.equal(reconciled.world.rooms[areaId].podSeats, 5)
  assert.deepEqual(reconciled.world.items[id], edited.world.items[id])
})

test('a saved grid and its first-fit desks migrate once; both parts share the new footprint when only one grows', () => {
  const office = createDefaultOffice()
  const desk = catalogOffice.world.items['desk-query']
  for (const [index, part] of office.parts.entries()) {
    const room = office.world.rooms[part.areaId]
    delete room.podSeats
    if (index === 0) room.bounds[0] -= 5
    else room.bounds[2] += 5
    const [l, n, r, s] = room.bounds
    const old = (template, pose) => ({ ...structuredClone(template), room: part.areaId, pose })
    const grid = old(desk, [l + 3, 0, n + 3, 0])
    part.memberIds = members.slice(index * 5, index * 5 + 5)
    part.leadAgent = part.memberIds[0]
    grid.deskOwner = part.leadAgent
    office.world.items['part-desk-' + index + '-0'] = grid
    office.world.items['part-partition-' + index] = old(catalogOffice.world.items['work-glazed-screen'], [(l + r) / 2, 0, s - .35, 0])
    for (const [j, [x, z]] of [[5.5, 1.5], [9, 1.5], [9, 4], [2, 6.5]].entries()) {
      const extra = old(desk, [l + x, 0, n + z, 0])
      if (j < 3) extra.deskOwner = part.memberIds[j + 1] // previous migration already released one chair
      office.world.items['workstation-' + (1 + index * 4 + j)] = extra
    }
  }
  const roster = office.parts.flatMap(p => p.memberIds)
  const migrated = migrateOffice(office, roster)
  for (const part of migrated.parts) {
    assert.equal(migrated.world.rooms[part.areaId].podSeats, 5)
    assert.equal(furniture(migrated, part).length, 9)
    assert.equal(furniture(migrated, part).filter(([, i]) => !!i.deskOwner).length, 5)
  }
  assert.deepEqual(migrateOffice(migrated, roster), migrated)
  const neighbour = structuredClone(migrated.world.rooms['office-analysis'])
  migrated.parts[0].memberIds.push(...members.slice(10))
  const grown = assignPartDesks(migrated)
  const [a, b] = grown.parts.map(p => grown.world.rooms[p.areaId].bounds)
  assert.equal(a[2] - a[0], 9)
  assert.equal(b[2] - b[0], 9)
  assert.equal(b[0] - a[2], 4)
  assert.deepEqual([a[1], a[3]], [b[1], b[3]])
  assert.deepEqual(grown.world.rooms['office-analysis'], neighbour)
  const leaderZ = grown.parts.map(p => furniture(grown, p).find(([, i]) => i.deskOwner === p.leadAgent)[1].pose[2])
  assert.ok(leaderZ[1] > leaderZ[0], 'the smaller pod is centred along the shared depth')

  const moved = structuredClone(office)
  moved.world.items['part-desk-0-0'].label = '사용자 지정 이름'
  const custom = migrateOffice(moved, roster)
  assert.deepEqual(custom.world.items['part-desk-0-0'], moved.world.items['part-desk-0-0'])
})

test('a pod growing into a slot ID used by another room preserves that item and keeps a stable seat ID', () => {
  const office = smallOffice(1)
  const manual = { ...structuredClone(catalogOffice.world.items['work-desk-screen']), room: 'office', pose: [-2, 0, -4, 0] }
  const reserved = 'pod-' + office.parts[0].areaId + '-seat-1'
  office.world.items[reserved] = manual
  office.parts[0].memberIds.push(members[1])
  const next = assignPartDesks(office)
  assert.deepEqual(next.world.items[reserved], manual)
  const seats = furniture(next).filter(([, i]) => i.deskOwner === members[1])
  assert.equal(seats.length, 1)
  assert.notEqual(seats[0][0], reserved)
  assert.deepEqual(assignPartDesks(next), next)
})

test('new work areas fill an open column then extend the existing two-column rows', () => {
  let office = smallOffice(5)
  const rooms = [office.parts[0].areaId]
  for (let i = 0; i < 3; i++) {
    const added = addSpace(office, 'work', 'office')
    office = added.office
    rooms.push(added.id)
  }
  const [a, b, c, d] = rooms.map(id => office.world.rooms[id].bounds)
  assert.deepEqual([a[1], a[3]], [b[1], b[3]])
  assert.equal(b[0] - a[2], 4)
  assert.equal(c[0], a[0])
  assert.equal(d[0], b[0])
  assert.deepEqual([c[1], c[3]], [d[1], d[3]])
  assert.ok(a[1] - c[3] >= 1.2 - 1e-6 || c[1] - a[3] >= 1.2 - 1e-6)
})
