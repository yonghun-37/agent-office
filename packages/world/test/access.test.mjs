import test from 'node:test'
import assert from 'node:assert/strict'
import { createDefaultOffice, deriveNavigation } from '../dist/index.js'

test('entry and exit share the badge lane, and the fab is reachable only through a gowning passage', () => {
  const office = createDefaultOffice()
  const nav = deriveNavigation(office)
  const outside = 'entrance/outside',
    inside = 'entrance/inside'
  const desk = 'analysis-desk/' + office.world.items['analysis-desk'].workSpots[0].id
  assert.deepEqual(
    nav.edges.filter((edge) => edge.includes(outside)),
    [[outside, inside]],
  )
  assert.equal(nav.route(outside, desk)[0], inside)
  assert.equal(nav.route(desk, outside).at(-2), inside)
  const toFab = nav.route(
    outside,
    'instrument-terminal/' + office.world.items['instrument-terminal'].workSpots[0].id,
  )
  assert.ok(toFab.includes('airlock/entry'))
  assert.equal(toFab[toFab.indexOf('airlock/entry') + 1], 'airlock/exit')
  delete office.world.items.airlock
  assert.deepEqual(deriveNavigation(office).route(outside, toFab.at(-1)), [])
})

test('entry stays on the exterior when another floor covers the original entrance', async () => {
  const { siteAccess } = await import('../dist/index.js')
  const office = createDefaultOffice()
  const [l, , r, s] = office.world.rooms.office.bounds
  office.world.rooms.extension = { ...office.world.rooms.office, bounds: [l, s, r, s + 10] }
  const nav = deriveNavigation(office)
  const outside = nav.nodes['entrance/outside']
  assert.ok(
    Object.values(office.world.rooms).every(
      ({ bounds: [left, north, right, south] }) =>
        outside[0] < left || outside[0] > right || outside[2] < north || outside[2] > south,
    ),
  )
  assert.ok(siteAccess(office).barriers.length)
})

test('a solid exterior wall diverts the gate to a clear section of frontage', async () => {
  const { siteAccess } = await import('../dist/index.js')
  const o = createDefaultOffice()
  const entry = siteAccess(o).entrance
  o.world.walls.front = {
    kind: 'window',
    room: entry.room,
    from: [entry.x - 4, entry.z],
    to: [entry.x + 4, entry.z],
    openings: [],
  }
  const moved = siteAccess(o).entrance
  assert.ok(Math.abs(moved.x - entry.x) > 4 || moved.z !== entry.z)
})
