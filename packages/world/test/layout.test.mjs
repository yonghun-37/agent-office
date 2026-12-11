import assert from 'node:assert/strict'
import test from 'node:test'
import { catalogLayout } from './fixtures/catalog-office.mjs'
import * as world from '../dist/index.js'

test('fresh offices and the wizard match the two-part reference and route real members to their own line', () => {
  const members = ['agent/kim', 'agent/lee', 'agent/park', 'agent/yun', 'agent/cho']
  const o = world.createDefaultOffice(members)
  const recipe = world.defaultLayoutRecipe(members)
  assert.deepEqual(o.parts.map(p => p.name), ['C.PKG 파트', 'S.PKG 파트'])
  assert.deepEqual(o.parts.map(p => p.memberIds), [[members[0], members[2], members[4]], [members[1], members[3]]])
  assert.deepEqual(o.parts.map(p => p.leadAgent), members.slice(0, 2))
  assert.deepEqual(o.parts.map(p => p.lineIds), [['cpkg'], ['spkg']])
  assert.deepEqual(recipe.parts, o.parts)
  const regenerated = world.generateOfficeLayout(catalogLayout(), world.defaultLayoutRecipe())
  assert.deepEqual(regenerated.routing, o.routing)
  // Default installations furnish the lobby. The wizard starts with the selected room furniture.
  const wizardWorld = office => ({
    ...office.world,
    items: Object.fromEntries(Object.entries(office.world.items).filter(([,item]) => !item.tags.includes('mascot'))),
  })
  assert.deepEqual(regenerated.world, wizardWorld(world.createDefaultOffice()))
  assert.deepEqual(Object.values(o.world.items).filter(i => i.gateFor === 'airlock').map(i => i.gateSide), ['entry', 'exit'])
  assert.deepEqual(o.lines.map(l => [l.id, l.name]), [['cpkg', 'C.PKG'], ['spkg', 'S.PKG (HBM)']])
  assert.deepEqual(recipe.lines.map(l => l.template), ['pkg', 'hbm'])
  assert.equal(Object.values(o.world.rooms).filter(r => r.kind === 'meeting').length, 2)
  assert.equal(Object.values(o.world.rooms).filter(r => r.kind === 'lounge').length, 1)
  assert.ok(o.world.rooms['office-analysis'])
  assert.ok(o.world.rooms.analysis)
  assert.deepEqual(world.generateOfficeLayout(o, recipe).world, wizardWorld(o))
  for (const [question, part] of [['hbm 수율', 'spkg'], ['S.PKG 검사', 'spkg'], ['C.PKG 현황', 'cpkg'], ['오늘 현황', 'cpkg']])
    assert.equal(world.matchQuestion(o, question).partId, part)
  for (const part of o.parts)
    for (const member of part.memberIds)
      assert.ok(Object.values(o.world.items).some(i => i.room === part.areaId && i.deskOwner === member), member)
})

test('v2 migration retains edited geometry and groups the roster and existing bays', () => {
  const source = catalogLayout()
  for (const key of ['parts', 'lines', 'routing', 'brand']) delete source[key]
  source.schemaVersion = 2
  source.display.monitorScreen = 'claude'
  source.world.bays.pkg.label = 'A동 패키징'
  source.world.rooms.work.label = '사용자 파트 공간'
  const migrated = world.migrateOffice(source, ['agent/a'])
  assert.equal(migrated.parts.length, 1)
  assert.equal(migrated.parts[0].name, '사무 공간 1')
  assert.deepEqual(migrated.parts[0].memberIds, ['agent/a'])
  assert.ok(migrated.lines.some((l) => l.name === 'A동 패키징' && l.bayIds.includes('pkg')))
  const layout = structuredClone(migrated.world)
  for (const item of Object.values(layout.items)) delete item.deskOwner
  const expected = structuredClone(world.repairShowerGates(source).office.world)
  for (const [id, w] of Object.entries(layout.walls)) if (w.auto || w.generatedEnclosure) delete layout.walls[id]
  assert.deepEqual(layout, expected)
  assert.deepEqual(migrated.display, source.display)
  assert.deepEqual(world.migrateOffice(JSON.parse(JSON.stringify(migrated))), migrated)
})

test('a template recipe builds requested rooms, assigned desks and distinct optimized production bays', () => {
  const base = world.createDefaultOffice()
  const recipe = world.defaultLayoutRecipe(['agent/a', 'agent/b', 'agent/c'])
  recipe.lounges = 0
  recipe.meetingRooms = 2
  recipe.analysis = false
  recipe.lines = [
    { id: 'line-a', name: '양산 TEST', template: 'test', metrology: true },
    { id: 'line-b', name: '신뢰성/평가', template: 'reliability', metrology: false },
  ]
  recipe.parts[0].lineIds = ['line-a']
  recipe.parts.splice(1, 1, {
    ...recipe.parts[1],
    id: 'part-2',
    name: '검사',
    areaId: 'work-2',
    memberIds: ['agent/b'],
    lineIds: ['line-b'],
  })
  const o = world.generateOfficeLayout(base, recipe)
  world.assertOffice(o)
  const rooms = Object.values(o.world.rooms)
  assert.equal(rooms.filter((r) => r.kind === 'meeting').length, 2)
  assert.equal(rooms.filter((r) => r.kind === 'lounge' || r.kind === 'analysis').length, 0)
  assert.equal(o.lines[0].bayIds.length, 2)
  assert.equal(o.lines[1].bayIds.length, 1)
  const equipment = (line) => Object.values(o.world.items).filter((i) => i.bay === line.bayIds[0])
  assert.ok(equipment(o.lines[0]).every((i) => i.tags.includes('test')))
  assert.ok(equipment(o.lines[1]).every((i) => i.tags.includes('reliability')))
  for (const p of o.parts) {
    assert.equal(o.world.rooms[p.areaId].label, p.name)
    assert.deepEqual(
      Object.values(o.world.items)
        .filter((i) => i.room === p.areaId && i.deskOwner)
        .map((i) => i.deskOwner)
        .sort(),
      [...p.memberIds].sort(),
    )
  }
  assert.ok(world.siteAccess(o).barriers.length)
  const nav = world.deriveNavigation(o)
  const firstTool = Object.keys(o.world.items).find((k) => o.world.items[k] === equipment(o.lines[0])[0])
  assert.ok(nav.route('entrance/outside', firstTool + '/operator').includes('airlock/exit'))
})

test('repeated and mixed production templates each have a connected OHT network confined to their line', () => {
  const base = world.createDefaultOffice()
  const recipe = world.defaultLayoutRecipe()
  recipe.lines = ['pkg', 'pkg', 'hbm', 'test', 'reliability'].map((t, i) => ({
    id: 'line-' + i,
    name: t + i,
    template: t,
    metrology: true,
  }))
  recipe.parts.forEach((part, i) => { part.lineIds = [recipe.lines[i].id] })
  const o = world.generateOfficeLayout(base, recipe)
  const floors = o.lines.map((l) => o.world.bays[l.bayIds[0]].room)
  assert.equal(new Set(floors).size, floors.length)
  const rail = world.deriveOht(o)
  const portsByFloor = new Map()
  for (const [index, node] of rail.nodes.entries()) {
    if (!node.port) continue
    const b = o.world.items[node.port].bay
    if (b) portsByFloor.set(index, o.world.bays[b].room)
  }
  const neighbors = rail.nodes.map(() => [])
  for (const [a, b] of rail.edges) {
    neighbors[a].push(b)
    neighbors[b].push(a)
  }
  for (const floor of floors) {
    const ports = [...portsByFloor].filter(([, f]) => f === floor).map(([i]) => i)
    const reached = new Set([ports[0]])
    for (const n of reached) for (const next of neighbors[n]) reached.add(next)
    assert.ok(ports.length > 1 && ports.every((n) => reached.has(n)))
    assert.ok([...reached].every((n) => !portsByFloor.has(n) || portsByFloor.get(n) === floor))
  }
})

test('large new project rosters get larger work areas and every member has a reachable desk', () => {
  const members = Array.from({ length: 48 }, (_, i) => 'agent/user-' + i)
  const o = world.createDefaultOffice(members)
  world.assertOffice(o)
  assert.equal(
    new Set(
      Object.values(o.world.items)
        .map((i) => i.deskOwner)
        .filter((id) => members.includes(id)),
    ).size,
    members.length,
  )
})

test('office-only layouts fit empty and large parts and tolerate zero common rooms', () => {
  const recipe = world.defaultLayoutRecipe(Array.from({ length: 25 }, (_, i) => 'agent/user-' + i))
  recipe.parts.push({
    ...recipe.parts[0],
    leadAgent: undefined,
    id: 'empty',
    areaId: 'empty-room',
    name: '신규 파트',
    memberIds: [],
  })
  recipe.parts.forEach(p => { p.lineIds = [] })
  Object.assign(recipe, { meetingRooms: 0, lounges: 0, analysis: false, lines: [] })
  const o = world.generateOfficeLayout(world.createDefaultOffice(), recipe)
  world.assertOffice(o)
  assert.equal(Object.values(o.world.rooms).length, 4)
  assert.equal(Object.values(o.world.items).filter((i) => i.deskOwner).length, 25)
  assert.ok(world.siteAccess(o).entrance)
})

test('preset additions, renamed and removed bays keep line configuration usable', async () => {
  const { renameSpace, removeSpace, duplicateSpace } = await import('../dist/decor.js')
  const base = world.createDefaultOffice()
  const { office, id } = world.applyBayPreset(base, 'hbm')
  const line = office.lines.find((l) => l.bayIds.includes(id))
  assert.ok(line)
  const named = renameSpace(office, id, 'HBM-B')
  assert.equal(named.lines.find((l) => l.id === line.id).name, 'HBM-B')
  const extra = duplicateSpace(named, id)
  assert.ok(extra.office.lines.some((l) => l.bayIds.includes(extra.id)))
  named.parts[0].lineIds = [line.id]
  const removed = removeSpace(named, id)
  assert.deepEqual(removed.parts[0].lineIds, [])
  world.assertOffice(removed)
})

test('adding or copying a work area creates a selectable part and keeps the original roster', async () => {
  const { addSpace, duplicateSpace, removeSpace } = await import('../dist/decor.js')
  const base = world.createDefaultOffice()
  const empty = removeSpace(base, 'office')
  const added = addSpace(empty, 'work', '', base)
  const part = added.office.parts.find((p) => p.areaId === added.id)
  assert.equal(added.office.routing.defaultPartId, part?.id)
  assert.deepEqual(part?.memberIds, [])
  const copy = duplicateSpace(base, base.parts[0].areaId)
  assert.deepEqual(copy.office.parts.find((p) => p.areaId === copy.id)?.memberIds, [])
  assert.deepEqual(copy.office.parts[0].memberIds, base.parts[0].memberIds)
})

test('automatic OHT schedules each TEST floor when both lines keep their original rails', async () => {
  const { ohtRoute } = await import('../dist/scene.js')
  const recipe = world.defaultLayoutRecipe()
  recipe.analysis = false
  recipe.lines = ['a', 'b'].map((id) => ({ id, name: 'TEST ' + id, template: 'test', metrology: false }))
  recipe.parts.forEach((part, i) => { part.lineIds = [recipe.lines[i].id] })
  const office = world.generateOfficeLayout(world.createDefaultOffice(), recipe)
  for (const floor of Object.values(office.world.rooms)) delete floor.ohtRouting
  const network = world.deriveOht(office)
  assert.equal(network.tours?.length, 2)
  for (const [i, tour] of network.tours.entries()) {
    const bay = office.lines[i].bayIds[0]
    const ports = network.nodes.map((n) => n.port).filter((id) => id && office.world.items[id].bay === bay)
    assert.deepEqual(new Set(tour), new Set(ports))
    for (const [j, from] of tour.entries())
      assert.ok(ohtRoute(network, from, tour[(j + 1) % tour.length]).length)
  }
})

test('optional office analysis area supports reference work without a fab or a gowning passage', () => {
  const recipe = world.defaultLayoutRecipe(['agent/analyst'])
  recipe.analysis = true
  recipe.lines = []
  recipe.parts.forEach(p => { p.lineIds = [] })
  const o = world.generateOfficeLayout(world.createDefaultOffice(), recipe)
  const area = Object.entries(o.world.rooms).find(([, r]) => r.kind === 'analysis' && r.parent === 'office')
  assert.ok(area)
  assert.ok(!Object.values(o.world.rooms).some((r) => r.kind === 'cleanroom'))
  assert.ok(!Object.values(o.world.items).some((i) => i.capabilities.includes('gown')))
  const fixtures = Object.entries(o.world.items).filter(([, i]) => i.room === area[0])
  assert.deepEqual(
    new Set(fixtures.map(([, i]) => i.type)),
    new Set(['workstation', 'kiosk', 'catalogShelf', 'libraryShelf', 'structureTable', 'evidenceBoard']),
  )
  const nav = world.deriveNavigation(o)
  for (const [id, item] of fixtures)
    for (const spot of item.workSpots)
      assert.ok(nav.route('entrance/inside', id + '/' + spot.id, false).length, id)
  for (const [tool, place] of [
    ['catalog_search', 'resource-catalog'],
    ['doc_search', 'resource-library'],
    ['product_structure', 'resource-structure'],
    ['glossary_lookup', 'resource-glossary'],
  ]) {
    const [step] = world.createInterpreter(o).apply({
      kind: 'tool.start',
      sessionID: 'analysis',
      id: tool,
      created: 1,
      tool,
    }).assignments
    assert.equal(step.place, place)
  }
})
