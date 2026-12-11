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
  desk.type = 'desk' // Legacy flat desk, with a different surface height.
  desk.pose[3] = 90
  desk.scale = [0.85, 1.15, 0.95]
  for (const office of [base, wizard]) {
    const original = JSON.stringify(office)
    const items = Object.values(office.world.items)
    for (const theme of ['default', 'spring', 'summer', 'autumn', 'winter']) {
      const anchors = themeAnchors(office, theme)
      assert.ok(anchors.some((a) => a.asset === 'shelf' && office.world.rooms[a.room].kind === 'lounge'))
      assert.equal(anchors.filter((a) => ['tree','big-tree'].includes(a.asset)).length, Number(theme === 'winter'))
      const seasonal = theme !== 'default'
      const desks = items.filter(i => zoneOf(office, i.room) === 'office' && ['desk', 'workstation'].includes(i.type))
      const deskAssets = { spring: ['spring-leaves'], summer: ['fan', 'iced-cups'], autumn: ['harvest-bowl'], winter: ['winter-sprig'] }
      const tables = items.filter(i => i.type === 'meetingTable' && zoneOf(office, i.room) === 'office')
      for (const item of [...desks, ...tables]) {
        const meeting = item.type === 'meetingTable'
        const height = meeting ? .881 : item.type === 'desk' ? 1.028 : .856
        const objects = anchors.filter(a => {
          if (/^(query-launcher|wren)/.test(a.asset) || a.room !== item.room) return false
          const [x, y, z] = local(a.position, item.pose, item.scale)
          return Math.abs(y - height) < .001 && Math.abs(x) < 1.25 && Math.abs(z) < (meeting ? 1.56 : .56)
        })
        assert.equal(objects.length, Number(seasonal), theme + ' on ' + item.label)
        if (seasonal) {
          const greenery = { spring: 'blossoms', summer: 'palm', autumn: 'maple', winter: 'winter-sprig' }
          assert.ok((meeting ? [greenery[theme]] : deskAssets[theme]).includes(objects[0].asset))
        }
      }
      const lounges = Object.values(office.world.rooms).filter(r => r.kind === 'lounge')
      assert.equal(anchors.filter(a => a.asset.endsWith('-rug')).length, seasonal ? lounges.length : 0)
      const eligibleWindows = Object.values(office.world.walls).filter(w => w.kind === 'window' &&
        zoneOf(office, w.room) === 'office' && Math.hypot(w.to[0]-w.from[0], w.to[1]-w.from[1]) >= .7)
      assert.equal(anchors.filter(a => a.asset === 'string-lights').length,
        theme === 'winter' ? Math.min(6, eligibleWindows.length) : 0)
      for (const a of anchors) {
        assert.equal(zoneOf(office, a.room), 'office')
        if (a.asset.endsWith('-rug')) {
          const [l,n,r,s] = office.world.rooms[a.room].bounds
          const [x,y,z] = a.position
          assert.ok(y > .019 && y < .04 && x - 3*a.scale[0] > l && x + 3*a.scale[0] < r)
          assert.ok(z - 2*a.scale[2] > n && z + 2*a.scale[2] < s)
          continue
        }
        if (['tree','big-tree'].includes(a.asset)) {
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
    const tree = themeAnchors(office, 'winter').find(a => ['tree','big-tree'].includes(a.asset))
    assert.ok(tree)
    assert.equal(tree.position[1], 0)
    const [x, , z] = tree.position
    const nav = deriveNavigation(office)
    for (const [a, b] of nav.edges) {
      const [ax, , az] = nav.nodes[a], [bx, , bz] = nav.nodes[b]
      const dx = bx - ax, dz = bz - az
      const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz) || 0))
      assert.ok(Math.hypot(x - ax - t * dx, z - az - t * dz) > (tree.asset === 'big-tree' ? 1.04 : .52 * tree.scale[0]) + .18, 'tree overlaps ' + a + ' → ' + b)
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

test('seasonal catalog covers every GLB and portrait, and visibility follows the resolved theme', async () => {
  const { readdirSync } = await import('node:fs')
  const { seasonalTemplates, seasonalVisible } = await import('../dist/scene.js')
  const files = readdirSync(new URL('../../../assets/runtime/seasons/', import.meta.url))
  const catalog = seasonalTemplates('office')
  assert.deepEqual(catalog.map(i => i.type + '.glb').sort(), files.filter(f => f.endsWith('.glb')).sort())
  for (const item of catalog) {
    assert.ok(files.includes(item.type + '.webp'))
    assert.equal(item.asset, '/assets/seasons/' + item.type + '.glb')
    assert.ok(item.footprint[0] < item.footprint[2] && item.footprint[1] < item.footprint[3])
  }
  const tree = catalog.find(i => i.type === 'big-tree')
  assert.equal(seasonalVisible(tree, themeForMonth(3)), false)
  assert.equal(seasonalVisible(tree, themeForMonth(12)), true)
  assert.equal(seasonalVisible({ ...tree, seasonVisibility: 'always' }, 'spring'), true)
})

test('placed decorations snap to surfaces and replace only matching automatic assets in their room', async () => {
  const { seasonalTemplates } = await import('../dist/scene.js')
  const { placeItems, moveItems, removeItems, scaleSeasonalItem } = await import('../dist/decor.js')
  const office = createDefaultOffice()
  const template = type => seasonalTemplates('office').find(i => i.type === type)
  const table = Object.values(office.world.items).find(i => i.type === 'meetingTable')
  table.pose[3] = 90
  table.scale = [1, 1.3, .8]
  const [x,,z] = table.pose
  const { office: placed, ids } = placeItems(office, template('blossoms'), x, z, true)
  const item = placed.world.items[ids[0]]
  assert.equal(item.pose[1], table.pose[1] + .881 * 1.3)
  assert.equal(item.room, table.room)
  const anchors = themeAnchors(placed, 'spring')
  assert.ok(anchors.some(a => a.asset === 'blossoms' && a.room !== table.room))
  assert.ok(!anchors.some(a => a.asset === 'blossoms' && a.room === table.room))
  assert.ok(themeAnchors(removeItems(placed, ids), 'spring').some(a => a.asset === 'blossoms' && a.room === table.room))
  assert.deepEqual(themeAnchors({ ...placed, display: { ...placed.display, autoDecor: false } }, 'winter'), [])
  const floor = moveItems(placed, ids, -30-x, -32-z, true)
  assert.ok(floor.world.items[ids[0]].pose[1] < .03)
  assert.deepEqual(scaleSeasonalItem(floor, ids[0], .5).world.items[ids[0]].scale, [.5,.5,.5])
  const wall = placeItems(office, template('wreath'), -32, -36, true)
  const wreath = wall.office.world.items[wall.ids[0]]
  assert.equal(wreath.room, 'lounge')
  assert.equal(wreath.pose[3], 90)
  assert.ok(wreath.pose[0] > -33 && wreath.pose[0] < -32.8 && wreath.pose[1] > 1.5)
  assertOfficeShape(wall.office)
})
