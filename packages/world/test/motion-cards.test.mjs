import assert from 'node:assert/strict'
import test from 'node:test'
import { createDefaultOffice, assertOffice, defaultLayoutRecipe, generateOfficeLayout } from '../dist/index.js'
import * as scene from '../dist/scene.js'

const target = (tool, server = 'lab') => ({ tool, server, description: '' })
const start = (office, tool, extra = {}) =>
  scene.createInterpreter(office).apply({
    ...tool,
    id: 'start',
    sessionID: 'session',
    created: 1,
    kind: 'tool.start',
    agent: 'resident',
    ...extra,
  }).assignments[0]

test('recommendations distinguish specific tool names, bilingual descriptions and unknown tools', () => {
  for (const [tool, description, expected] of [
    ['sql_query', '', 'query'],
    ['find', '공정 데이터 조회', 'query'],
    ['doc_search', 'search the fab', 'document'],
    ['search', '', 'document'],
    ['catalog_search', '', 'catalog'],
    ['find', '용어 정의 확인', 'glossary'],
    ['product_structure', '', 'structure'],
    ['check', '설비 점검', 'equipment'],
    ['fab', '', 'equipment'],
    ['spc_query', '', 'metrology'],
    ['docker_build', '', null],
    ['spc_histogram', '', 'metrology'],
    ['compute', '분포 검토', 'metrology'],
    ['report', '', 'meeting'],
    ['write_up', '회의 준비', 'meeting'],
    ['unknown', '', null],
  ])
    assert.equal(scene.suggestMotionCard?.({ tool, description, server: 'unrelated' }), expected, tool)
})

test('legacy rules survive card round-trips, and explicit tool identity takes priority over its server', () => {
  const office = createDefaultOffice(['agent/resident'])
  office.rules.unshift({ match: 'lab:*', activity: 'library', label: '원문 확인', motions: { error: 'sad' } })
  const legacy = structuredClone(office)
  const tools = [
    ...office.rules.map((r) => {
      const key = r.match.replaceAll('*', 'sample')
      const [server, tool] = key.split(':')
      return tool ? { server, tool, description: key } : target(server, null)
    }),
    target('lab_scan'),
    target('scan'),
    target('doc_search', 'plant_docs'),
    target('catalog_search', 'plant_catalog'),
    target('catalog_table', 'plant_catalog'),
    target('clickhouse_query', 'plant_clickhouse'),
  ]
  const before = tools.map((t) => start(office, t))
  assert.equal(scene.motionMapping?.(office, target('lab_scan')).source, 'legacy')
  scene.setMotionCard(office, { server: 'lab' }, 'desk')
  scene.setMotionCard(office, target('lab_scan'), 'query')
  scene.setMotionCard(office, { server: 'lab' }, 'catalog')
  assert.equal(scene.motionMapping(office, target('lab_scan')).source, 'override')
  assert.equal(start(office, target('lab_scan'), { fabContext: true }).place, 'instrument-terminal')
  assert.equal(scene.motionMapping(office, target('scan')).source, 'server')
  assert.equal(start(office, target('scan')).place, 'resource-catalog')
  assertOffice(office)
  scene.setMotionCard(office, target('lab_scan'), 'catalog')
  assert.equal(scene.motionMapping(office, target('lab_scan')).source, 'server')
  scene.setMotionCard(office, { server: 'lab' }, null)
  assert.deepEqual(office.rules, legacy.rules)
  assert.deepEqual(office.activities, legacy.activities)
  const restored = JSON.parse(JSON.stringify(office))
  assert.deepEqual(
    tools.map((t) => start(restored, t)),
    before,
  )
})

test('the caller owns advanced activity even when a legacy owner or another routed part is present', () => {
  const office = createDefaultOffice(['agent/resident', 'agent/other'])
  office.activities.library.owner = 'agent/other'
  assert.equal(start(office, target('doc_search', 'plant_docs')).actor, 'agent/resident')
})

for (const [agent, lineId, routedPart, tag] of [
  ['resident', 'cpkg', 'spkg', 'pkg'],
  ['other', 'spkg', 'cpkg', 'hbm'],
]) {
  test(`equipment uses the caller’s ${lineId} machines and falls back to their desk when unavailable`, () => {
    const office = createDefaultOffice(['agent/resident', 'agent/other'])
    const actor = 'agent/' + agent
    const { items } = office.world
    const { bayIds } = office.lines.find(line => line.id === lineId)
    const machines = Object.keys(items).filter(id => bayIds.includes(items[id].bay) && items[id].tags.includes(tag))
    assert.ok(machines.length > 1)
    const walk = target('walk')
    scene.setMotionCard(office, { server: 'lab' }, 'equipment')
    const assignment = () => start(office, walk, { agent, partId: routedPart })
    const live = assignment()
    assert.ok(live.tour.length > 1 && live.tour.every(id => machines.includes(id)))
    assert.ok(machines.includes(live.place))
    assert.match(live.motion, /read_screen|inspect_crouch|clipboard_check|point_screen_explain/)
    assert.equal(scene.motionCardAvailable(office, 'equipment', actor), true)
    assert.deepEqual(new Set(scene.previewTool(office, walk, agent).places), new Set(machines))

    const [unmapped, ...unavailable] = machines
    delete items[unmapped].bay
    for (const id of unavailable) items[id].visitable = false
    assert.equal(scene.motionCardAvailable(office, 'equipment', actor), false)
    const missing = assignment()
    assert.equal(items[missing.place].deskOwner, actor)
    assert.equal(missing.motion, 'typing')
    assert.equal(missing.gowning, undefined)
    assert.deepEqual(missing.tour, [missing.place])
    assert.deepEqual(scene.previewTool(office, walk, agent).places, [missing.place])
    scene.setMotionCard(office, { server: 'lab' }, 'desk')
    assert.equal(assignment().place, missing.place)
  })
}

test('a custom activity occupying a generated ID survives edits, including explicit raw motion settings', () => {
  const office = createDefaultOffice(['agent/resident'])
  const custom = (office.activities['motion-document'] = { ...office.activities.structure, label: 'custom' })
  assert.equal(typeof scene.setMotionCard, 'function')
  scene.setMotionCard(office, target('literal*name', 'plant.line'), 'document')
  const rule = scene.motionMapping(office, target('literal*name', 'plant.line')).rule
  assert.notEqual(rule.activity, 'motion-document')
  assert.equal(scene.motionMapping(office, target('literalOTHERname', 'plant.line')).source, 'unassigned')
  rule.label = 'custom label'
  rule.motions = { success: 'cheer', error: 'sad' }
  scene.setMotionCard(office, target('literal*name', 'plant.line'), 'glossary')
  assert.equal(start(office, target('literal*name', 'plant.line')).place, 'resource-glossary')
  assert.equal(
    start(office, target('literal*name', 'plant.line'), { kind: 'tool.end', status: 'failed' }).motion,
    'sad',
  )
  assert.equal(start(office, target('literal*name', 'plant.line')).label, 'custom label')
  assert.deepEqual(office.activities['motion-document'], custom)
})

test('changing server defaults releases identical plain overrides and retains custom rule motions', () => {
  const office = createDefaultOffice(['agent/resident'])
  scene.setMotionCard(office, { server: 'lab' }, 'query')
  for (const name of ['plain', 'custom']) scene.setMotionCard(office, target(name), 'glossary')
  scene.motionMapping(office, target('custom')).rule.motions = { error: 'sad' }
  scene.setMotionCard(office, { server: 'lab' }, 'glossary')
  assert.equal(scene.motionMapping(office, target('plain')).source, 'server')
  assert.equal(scene.motionMapping(office, target('custom')).source, 'override')
  scene.setMotionCard(office, { server: 'lab' }, 'catalog')
  assert.equal(scene.motionMapping(office, target('plain')).card, 'catalog')
  assert.equal(start(office, target('custom'), { kind: 'tool.end', status: 'failed' }).motion, 'sad')
})

test('all nine cards use real work spots, and preview shows the same eligible locations as live work', () => {
  const recipe = defaultLayoutRecipe(['agent/resident'])
  // Metrology is shared even when the only gauges are on the other part’s line.
  recipe.lines.find(line => line.id === 'spkg').metrology = true
  const office = generateOfficeLayout(createDefaultOffice(), recipe)
  const inspect = target('check')
  for (const [id, type, motion] of [
    ['query', 'workstation', /^typing$/],
    ['document', 'libraryShelf', /read_screen|take_notes/],
    ['catalog', 'catalogShelf', /read_screen|take_notes/],
    ['glossary', 'kiosk', /mouse_click|read_screen/],
    ['structure', 'structureTable', /point|take_notes/],
    ['equipment', /^pkg-/, /read_screen|inspect_crouch|clipboard_check|point_screen_explain/],
    ['metrology', /^met-/, /^take_notes$/],
    ['meeting', 'meetingTable', /present|take_notes/],
    ['desk', 'workstation', /typing|read_screen/],
  ]) {
    scene.setMotionCard(office, { server: 'lab' }, id)
    const live = start(office, inspect)
    assert.ok(live.spot, id)
    assert.match(
      office.world.items[live.place].type,
      typeof type === 'string' ? new RegExp('^' + type + '$') : type,
    )
    assert.match(live.motion, motion)
    assert.equal(scene.motionCardAvailable(office, id, 'agent/resident'), true)
    const preview = scene.previewTool(office, inspect, 'resident')
    assert.equal(preview.matched, true)
    assert.ok(preview.places.includes(preview.place), id)
    assert.ok(live.tour.every(stop => preview.places.includes(stop)), id)
  }
  const desk = Object.values(office.world.items).find((i) => i.deskOwner === 'agent/resident')
  desk.type = 'desk'
  assert.equal(start(office, target('unrelated', null)).motion, 'typing')
})

test('an advanced pattern edit is immediately honored in live and preview, and is retained on subsequent card edits', () => {
  const office = createDefaultOffice(['agent/resident'])
  const scoped = target('raw')
  scene.setMotionCard(office, scoped, 'catalog')
  const row = scene.motionMapping(office, scoped).rule
  row.match = 'keyword:custom text'
  assert.equal(scene.motionMapping(office, scoped).source, 'unassigned')
  assert.equal(scene.previewTool(office, scoped, 'resident').matched, false)
  const renamed = { ...target('other'), description: 'custom text' }
  assert.equal(start(office, renamed).place, 'resource-catalog')
  scene.setMotionCard(office, scoped, 'query')
  assert.equal(scene.motionMapping(office, renamed).rule.match, 'keyword:custom text')
  assert.equal(scene.previewTool(office, renamed, 'resident').place, 'resource-catalog')
})

test('a placed asset without an accessible work spot uses the desk fallback', () => {
  const office = createDefaultOffice(['agent/resident'])
  office.world.items['resource-library'].workSpots = []
  scene.setMotionCard(office, { server: 'lab' }, 'document')
  const work = start(office, target('open'))
  assert.equal(office.world.items[work.place].deskOwner, 'agent/resident')
  assert.equal(scene.motionCardAvailable(office, 'document', 'agent/resident'), false)
})

test('equipment previews use a member with a mapped line when the default part has none', () => {
  const office = createDefaultOffice(['agent/office', 'agent/operator'])
  office.parts.find(part => part.id === office.routing.defaultPartId).lineIds = []
  assert.equal(scene.motionPreviewActor(office, 'equipment'), 'agent/operator')
  assert.equal(scene.motionPreviewActor(office, 'desk'), 'agent/office')
})
