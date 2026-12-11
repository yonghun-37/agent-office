import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { assertOfficeShape, createDefaultOffice, defaultLayoutRecipe, generateOfficeLayout } from '../dist/index.js'
import {
  deriveNavigation,
  itemBounds,
  local,
  siteAccess,
  themeAnchors,
  themeForMonth,
  zoneOf,
} from '../dist/scene.js'

test('meteorological seasons use the calendar month from the bridge, including December and January', () => {
  assert.deepEqual(
    Array.from({ length: 12 }, (_, i) => themeForMonth(i + 1)),
    [
      'winter',
      'winter',
      'spring',
      'spring',
      'spring',
      'summer',
      'summer',
      'summer',
      'autumn',
      'autumn',
      'autumn',
      'winter',
    ],
  )
})

test('lobby sculptures leave the original gate and resident seats reachable on fresh installations', () => {
  const office = createDefaultOffice(['agent/a', 'agent/b'])
  const statues = Object.values(office.world.items).filter((item) => item.tags.includes('mascot'))
  assert.deepEqual(statues.map((i) => i.type).sort(), ['query-launcher-statue', 'wren-statue'])
  const plain = structuredClone(office)
  for (const [id, item] of Object.entries(plain.world.items))
    if (item.tags.includes('mascot')) delete plain.world.items[id]
  assert.deepEqual(siteAccess(office).entrance, siteAccess(plain).entrance)
  const nav = deriveNavigation(office)
  for (const [id, item] of Object.entries(office.world.items))
    if (item.deskOwner) {
      const seat = id + '/' + item.workSpots[0].id
      assert.equal(nav.route('entrance/inside', seat).at(-1), seat)
    }
})

test('default and edited wizard floors anchor decoration to furnishings and solid wall spans', () => {
  const staff = ['agent/ara', 'agent/bom', 'agent/sol', 'agent/yeon']
  const base = createDefaultOffice(staff)
  const recipe = defaultLayoutRecipe(staff)
  recipe.parts.reverse()
  recipe.lines = []
  for (const part of recipe.parts) part.lineIds = []
  recipe.meetingRooms = 1
  recipe.lounges = 2
  const wizard = generateOfficeLayout(base, recipe)
  const desk = Object.values(wizard.world.items).find((i) => i.deskOwner)
  desk.pose[3] = 90
  desk.scale = [0.85, 1.15, 0.95]
  for (const office of [base, wizard]) {
    const original = JSON.stringify(office)
    const items = Object.values(office.world.items)
    for (const theme of ['default', 'spring', 'summer', 'autumn', 'winter']) {
      const anchors = themeAnchors(office, theme)
      assert.ok(anchors.some((a) => a.asset === 'shelf' && office.world.rooms[a.room].kind === 'lounge'))
      assert.equal(anchors.filter((a) => a.asset === 'tree').length, Number(theme === 'winter'))
      const accents = anchors.filter(a => !/^(query-launcher|wren|shelf|tree)/.test(a.asset))
      assert.ok(accents.length <= 3, theme + ' has too many seasonal accents')
      for (const a of anchors) {
        assert.equal(zoneOf(office, a.room), 'office')
        if (a.asset === 'tree') {
          assert.equal(a.position[1], 0)
          assert.equal(office.world.rooms[a.room].kind, 'lounge')
          continue
        }
        assert.ok(a.position[1] >= 0.59, a.asset + ' intrudes into walking space')
        if (
          a.room === 'office' ||
          a.asset === 'shelf' ||
          (office.world.rooms[a.room].kind === 'lounge' && a.position[1] > 1.8)
        )
          continue
        const support = items.find((i) => {
          const [x, , z] = a.position,
            [l, n, r, s] = itemBounds(i)
          return i.room === a.room && x >= l && x <= r && z >= n && z <= s
        })
        assert.ok(support, a.asset + ' must sit over an occupied footprint')
        const [x, , z] = local(a.position, support.pose, support.scale)
        assert.ok(support.workSpots.every((s) => Math.hypot(x - s.offset[0], z - s.offset[2]) > 0.3))
      }
      assert.deepEqual(themeAnchors(office, theme), anchors)
    }
    assert.equal(JSON.stringify(office), original)
    const disabled = { ...office, display: { ...office.display, mascotDolls: false } }
    assert.deepEqual(themeAnchors(disabled, 'default'), [])
    assert.ok(
      themeAnchors(disabled, 'winter').every(
        (a) => !a.asset.startsWith('wren') && !a.asset.startsWith('query-launcher'),
      ),
    )
  }
  recipe.lounges = 0
  const minimal = generateOfficeLayout(base, recipe)
  for (const office of [base, wizard, minimal]) {
    const tree = themeAnchors(office, 'winter').find(a => a.asset === 'tree')
    assert.ok(tree)
    assert.equal(tree.position[1], 0)
    const [x, , z] = tree.position
    const nav = deriveNavigation(office)
    for (const [a, b] of nav.edges) {
      const [ax, , az] = nav.nodes[a], [bx, , bz] = nav.nodes[b]
      const dx = bx - ax, dz = bz - az
      const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz) || 0))
      assert.ok(Math.hypot(x - ax - t * dx, z - az - t * dz) > .52 * tree.scale[0] + .18, 'tree overlaps ' + a + ' → ' + b)
    }
  }
})

test('every avatar picker choice can be saved in an office document', () => {
  const catalog = JSON.parse(readFileSync(new URL('../../../assets/runtime/characters/avatar-catalog.json', import.meta.url)))
  const office = createDefaultOffice()
  for (const [slot, choices] of Object.entries(catalog.parts)) {
    for (const id of choices) {
      office.avatars['agent/model'] = { parts: { [slot]: slot === 'accessories' ? [id] : id } }
      assert.doesNotThrow(() => assertOfficeShape(office), slot + '/' + id)
    }
  }
})
